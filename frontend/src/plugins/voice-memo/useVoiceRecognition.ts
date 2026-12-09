import { useState, useRef, useCallback, useEffect } from 'react';

export type VoiceRecognitionStatus = 'idle' | 'listening' | 'processing';

export interface UseVoiceRecognitionOptions {
  lang?: string;
  continuous?: boolean;
  interimResults?: boolean;
  onResult?: (transcript: string, isFinal: boolean) => void;
  onError?: (errorMessage: string) => void;
  onEnd?: (finalTranscript: string) => void;
}

export interface UseVoiceRecognitionReturn {
  isSupported: boolean;
  status: VoiceRecognitionStatus;
  transcript: string;
  interimTranscript: string;
  error: string | null;
  startListening: () => boolean;
  stopListening: (cancel?: boolean) => string;
  resetTranscript: () => void;
  setError: (error: string | null) => void;
}

export function isSecureEnvironment(): boolean {
  if (typeof window === 'undefined') return true;
  if (typeof window.isSecureContext === 'boolean') {
    if (window.isSecureContext) return true;
    const hostname = window.location.hostname;
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') {
      return true;
    }
    return false;
  }
  const hostname = window.location.hostname;
  return (
    window.location.protocol === 'https:' ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1'
  );
}

// Browser SpeechRecognition interface shims
interface SpeechRecognitionResultItem {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultList {
  length: number;
  item(index: number): SpeechRecognitionResultItem[];
  [index: number]: {
    isFinal: boolean;
    [subIndex: number]: SpeechRecognitionResultItem;
  };
}

interface SpeechRecognitionEventShim {
  resultIndex: number;
  results: SpeechRecognitionResultList;
}

interface SpeechRecognitionErrorEventShim {
  error: string;
  message?: string;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventShim) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventShim) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as any;
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function detachAndAbortRecognition(instance: SpeechRecognitionInstance | null): void {
  if (!instance) return;
  instance.onstart = null;
  instance.onresult = null;
  instance.onerror = null;
  instance.onend = null;
  try {
    instance.abort();
  } catch {
    // Ignore abort error
  }
}

export function useVoiceRecognition(
  options: UseVoiceRecognitionOptions = {}
): UseVoiceRecognitionReturn {
  const {
    lang = 'zh-CN',
    continuous = true,
    interimResults = true,
  } = options;

  const [status, setStatus] = useState<VoiceRecognitionStatus>('idle');
  const [transcript, setTranscript] = useState<string>('');
  const [interimTranscript, setInterimTranscript] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const fullTranscriptRef = useRef<string>('');
  const isListeningRef = useRef<boolean>(false);
  const isStartingRef = useRef<boolean>(false);
  const isCancelledRef = useRef<boolean>(false);
  const stopTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearStopTimeout = useCallback(() => {
    if (stopTimeoutRef.current !== null) {
      clearTimeout(stopTimeoutRef.current);
      stopTimeoutRef.current = null;
    }
  }, []);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const isSupported =
    typeof window !== 'undefined' &&
    !!getSpeechRecognitionConstructor() &&
    isSecureEnvironment();

  const resetTranscript = useCallback(() => {
    setTranscript('');
    setInterimTranscript('');
    fullTranscriptRef.current = '';
    setError(null);
  }, []);

  const stopListening = useCallback((cancel = false): string => {
    if (cancel) {
      clearStopTimeout();
      isCancelledRef.current = true;
      isListeningRef.current = false;
      isStartingRef.current = false;
      const current = recognitionRef.current;
      recognitionRef.current = null;
      detachAndAbortRecognition(current);
      setStatus('idle');
      return '';
    }

    if (!isListeningRef.current && !isStartingRef.current && !recognitionRef.current) {
      return fullTranscriptRef.current.trim();
    }

    isCancelledRef.current = false;
    setStatus('processing');

    const current = recognitionRef.current;
    if (current) {
      try {
        current.stop();
        // Safety fallback in case the browser speech engine never fires onend
        clearStopTimeout();
        stopTimeoutRef.current = setTimeout(() => {
          stopTimeoutRef.current = null;
          if (recognitionRef.current === current) {
            recognitionRef.current = null;
            detachAndAbortRecognition(current);
            isCancelledRef.current = false;
            isStartingRef.current = false;
            isListeningRef.current = false;
            setStatus('idle');
            optionsRef.current.onEnd?.(fullTranscriptRef.current.trim());
          }
        }, 3000);
        return fullTranscriptRef.current.trim();
      } catch {
        // Fallback if stop() throws synchronously
        clearStopTimeout();
        recognitionRef.current = null;
        detachAndAbortRecognition(current);
      }
    }

    isListeningRef.current = false;
    isStartingRef.current = false;
    setStatus('idle');
    const finalResult = fullTranscriptRef.current.trim();
    optionsRef.current.onEnd?.(finalResult);
    return finalResult;
  }, []);

  const startListening = useCallback((): boolean => {
    // Re-entrancy guard: prevent double-click from starting duplicate recognition sessions
    if (isStartingRef.current || isListeningRef.current) {
      return true;
    }

    const Constructor = getSpeechRecognitionConstructor();
    const isSecure = isSecureEnvironment();
    if (!Constructor || !isSecure) {
      const msg = !isSecure
        ? '语音识别需要 HTTPS 安全环境，请通过 https:// 访问或在 Chrome 中将该 IP 添加至安全白名单；已为您自动切换至手动输入'
        : '当前浏览器不支持原生语音识别 (SpeechRecognition)。请使用最新版 Chrome/Edge，或点击手动输入文字。';
      setError(msg);
      optionsRef.current.onError?.(msg);
      return false;
    }

    isStartingRef.current = true;
    isCancelledRef.current = false;
    resetTranscript();
    setError(null);

    // Detach handlers and abort any stale recognition instance before starting a new one
    if (recognitionRef.current) {
      const stale = recognitionRef.current;
      recognitionRef.current = null;
      isListeningRef.current = false;
      detachAndAbortRecognition(stale);
    }

    try {
      const recognition = new Constructor();
      recognition.continuous = continuous;
      recognition.interimResults = interimResults;
      recognition.lang = lang;

      recognition.onstart = () => {
        if (recognitionRef.current !== recognition) return;
        isStartingRef.current = false;
        isListeningRef.current = true;
        setStatus('listening');
      };

      recognition.onresult = (event: SpeechRecognitionEventShim) => {
        if (recognitionRef.current !== recognition) return;

        let finalChunk = '';
        let interimChunk = '';

        for (let i = 0; i < event.results.length; i++) {
          const item = event.results[i];
          const text = item[0]?.transcript || '';
          if (item.isFinal) {
            finalChunk += text;
          } else {
            interimChunk += text;
          }
        }

        const finalClean = finalChunk.trim();
        const interimClean = interimChunk.trim();
        const combined = [finalClean, interimClean].filter(Boolean).join(' ');
        // Always retain latest interim chunk in fullTranscriptRef so tail words are preserved
        fullTranscriptRef.current = combined;
        // Keep transcript (final only) and interimTranscript strictly disjoint to avoid double-concatenation
        setTranscript(finalClean);
        setInterimTranscript(interimClean);

        optionsRef.current.onResult?.(combined, !interimClean);
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventShim) => {
        if (recognitionRef.current !== recognition) return;
        if (event.error === 'aborted' && isCancelledRef.current) {
          return;
        }

        let errorMsg = `语音识别发生错误: ${event.error}`;
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          errorMsg = '麦克风权限未授予，请在浏览器地址栏允许麦克风访问，或点击手动输入。';
        } else if (event.error === 'no-speech') {
          errorMsg = '未检测到清晰语音输入，请靠近麦克风重试。';
        } else if (event.error === 'audio-capture') {
          errorMsg = '未找到可用的麦克风输入设备。';
        } else if (event.error === 'network') {
          errorMsg = '语音识别网络连接不稳定，请检查网络设置。';
        }

        setError(errorMsg);
        optionsRef.current.onError?.(errorMsg);

        // Release lock cleanly on fatal errors or if error fired before onstart
        if (
          !isListeningRef.current ||
          event.error === 'not-allowed' ||
          event.error === 'service-not-allowed' ||
          event.error === 'audio-capture' ||
          event.error === 'network'
        ) {
          clearStopTimeout();
          recognitionRef.current = null;
          detachAndAbortRecognition(recognition);
          isStartingRef.current = false;
          isListeningRef.current = false;
          setStatus('idle');
        }
      };

      recognition.onend = () => {
        if (recognitionRef.current !== recognition) return;
        clearStopTimeout();

        recognition.onstart = null;
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        recognitionRef.current = null;

        const wasCancelled = isCancelledRef.current;
        isCancelledRef.current = false;
        isStartingRef.current = false;
        isListeningRef.current = false;
        setStatus('idle');

        if (!wasCancelled) {
          optionsRef.current.onEnd?.(fullTranscriptRef.current.trim());
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
      return true;
    } catch (err: any) {
      const msg = `启动语音识别失败: ${err?.message || err}`;
      isStartingRef.current = false;
      isListeningRef.current = false;
      recognitionRef.current = null;
      setError(msg);
      setStatus('idle');
      optionsRef.current.onError?.(msg);
      return false;
    }
  }, [continuous, interimResults, lang, resetTranscript]);

  useEffect(() => {
    return () => {
      clearStopTimeout();
      isCancelledRef.current = true;
      isStartingRef.current = false;
      isListeningRef.current = false;
      const current = recognitionRef.current;
      recognitionRef.current = null;
      detachAndAbortRecognition(current);
    };
  }, []);

  return {
    isSupported,
    status,
    transcript,
    interimTranscript,
    error,
    startListening,
    stopListening,
    resetTranscript,
    setError,
  };
}
