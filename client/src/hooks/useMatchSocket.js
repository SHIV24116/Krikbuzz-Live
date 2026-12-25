import { useEffect, useRef, useState } from 'react';

export function useMatchSocket({ matchId, onBall, onCommentary, onChat, onPredictionScored, onInningsSummary }) {
  const [status, setStatus] = useState('connecting');
  const lastSeqRef = useRef(0);
  const callbacksRef = useRef({
    onBall,
    onCommentary,
    onChat,
    onPredictionScored,
    onInningsSummary
  });
  callbacksRef.current = {
    onBall,
    onCommentary,
    onChat,
    onPredictionScored,
    onInningsSummary
  };

  useEffect(() => {
    let ws = null;
    let reconnectTimer = null;
    let disposed = false;

    function connect() {
      if (disposed) return;
      setStatus('connecting');
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${lastSeqRef.current}`;
      ws = new WebSocket(url);

      ws.onopen = () => {
        if (!disposed) setStatus('connected');
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'ball') {
            if (typeof data.seq === 'number' && data.seq > lastSeqRef.current) {
              lastSeqRef.current = data.seq;
            }
            callbacksRef.current.onBall?.(data);
          } else if (data.type === 'commentary') {
            callbacksRef.current.onCommentary?.(data);
          } else if (data.type === 'chat') {
            callbacksRef.current.onChat?.(data.message);
          } else if (data.type === 'prediction_scored') {
            callbacksRef.current.onPredictionScored?.(data);
          } else if (data.type === 'innings_summary') {
            callbacksRef.current.onInningsSummary?.(data);
          }
        } catch {
          // Ignore malformed WS message
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        setStatus('reconnecting');
        reconnectTimer = setTimeout(connect, 1500);
      };

      ws.onerror = () => {
        ws?.close();
      };
    }

    connect();

    return () => {
      disposed = true;
      clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [matchId]);

  return {
    wsStatus: status,
    setLastSeq: (seq) => {
      if (seq > lastSeqRef.current) lastSeqRef.current = seq;
    }
  };
}
