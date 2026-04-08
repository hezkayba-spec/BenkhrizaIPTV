import React, { useEffect, useMemo, useRef, useState } from "react";
import Hls from "hls.js";

export default function HlsPlayer({
  manifestUrl,
  onFatalError,
}: {
  manifestUrl: string;
  onFatalError?: (info: { type: string; details: string }) => void;
}) {
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hlsRef = useRef<Hls | null>(null);

  const [audioTracks, setAudioTracks] = useState<Array<{ id: number; label: string }>>([]);
  const [subtitleTracks, setSubtitleTracks] = useState<Array<{ id: number; label: string }>>([]);
  const [selectedAudioTrackId, setSelectedAudioTrackId] = useState<number | null>(null);
  const [selectedSubtitleTrackId, setSelectedSubtitleTrackId] = useState<number | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [recordError, setRecordError] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<BlobPart[]>([]);

  const canRecord = useMemo(() => {
    return typeof MediaRecorder !== "undefined" && !!(videoRef.current as any)?.captureStream;
  }, []);

  const togglePiP = async () => {
    const video = videoRef.current;
    if (!video) return;
    const anyVideo = video as any;
    if (!anyVideo.requestPictureInPicture) return;
    try {
      if (document.pictureInPictureElement) {
        await (document as any).exitPictureInPicture();
      } else {
        await anyVideo.requestPictureInPicture();
      }
    } catch (e) {
      // ignore: PiP may be blocked by browser policy
    }
  };

  const toggleFullscreen = async () => {
    const video = videoRef.current;
    if (!video) return;
    try {
      if (document.fullscreenElement) {
        await (document as any).exitFullscreen();
      } else {
        await (video as any).requestFullscreen?.();
      }
    } catch {
      // ignore
    }
  };

  const stopRecordingAndDownload = () => {
    const rec = mediaRecorderRef.current;
    if (!rec) return;

    try {
      rec.stop();
    } catch {
      // ignore
    }
  };

  const startRecording = () => {
    const video = videoRef.current;
    if (!video) return;
    const anyVideo = video as any;
    const stream = anyVideo.captureStream?.();
    if (!stream) {
      setRecordError("Recording not supported for this stream (captureStream missing).");
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      setRecordError("MediaRecorder not supported in this runtime.");
      return;
    }

    setRecordError(null);
    recordChunksRef.current = [];

    const mimeTypeCandidates = [
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm",
    ];
    const mimeType = mimeTypeCandidates.find((m) => MediaRecorder.isTypeSupported?.(m)) ?? "";

    const recorder = mimeType
      ? new MediaRecorder(stream, { mimeType })
      : new MediaRecorder(stream);

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) recordChunksRef.current.push(event.data);
    };

    recorder.onstop = () => {
      const chunks = recordChunksRef.current;
      const blob = new Blob(chunks, { type: "video/webm" });
      const url = URL.createObjectURL(blob);

      const a = document.createElement("a");
      const fileName = `benkhrizaIPTV-recording-${new Date().toISOString().replace(/[:.]/g, "-")}.webm`;
      a.href = url;
      a.download = fileName;
      a.click();

      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setIsRecording(false);
    };

    mediaRecorderRef.current = recorder;
    recorder.start();
    setIsRecording(true);
  };

  const toggleRecording = () => {
    if (isRecording) stopRecordingAndDownload();
    else startRecording();
  };

  useEffect(() => {
    if (!manifestUrl) return;
    if (!videoRef.current) return;

    setError(null);
    setAudioTracks([]);
    setSubtitleTracks([]);
    setSelectedAudioTrackId(null);
    setSelectedSubtitleTrackId(null);

    const hls = new Hls({
      // In Electron + local proxy environments, disabling workers initially is often smoother.
      enableWorker: false,
      lowLatencyMode: false,
    });

    hlsRef.current = hls;
    hls.attachMedia(videoRef.current);
    hls.on(Hls.Events.MEDIA_ATTACHED, () => {
      hls.loadSource(manifestUrl);
    });

    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      const anyHls = hls as any;

      const aTracks = (anyHls.audioTracks ?? []) as Array<any>;
      const mappedAudio = aTracks
        .map((t) => ({
          id: typeof t.id === "number" ? t.id : typeof t.index === "number" ? t.index : -1,
          label: t.name || t.lang || t.label || `Audio ${t.id ?? t.index ?? ""}`.toString(),
        }))
        .filter((t) => t.id >= 0);
      setAudioTracks(mappedAudio);
      if (typeof anyHls.audioTrack === "number") setSelectedAudioTrackId(anyHls.audioTrack);

      const sTracks = (anyHls.subtitleTracks ?? []) as Array<any>;
      const mappedSub = sTracks
        .map((t, idx) => {
          const id = typeof t.id === "number" ? t.id : idx;
          const label = t.name || t.lang || t.label || `Subtitle ${id}`;
          return { id, label: String(label) };
        })
        .filter((t) => t.id >= 0);
      setSubtitleTracks(mappedSub);
      if (typeof anyHls.subtitleTrack === "number") setSelectedSubtitleTrackId(anyHls.subtitleTrack);
    });

    const onError = (_: unknown, data: { type: string; details: string; fatal: boolean }) => {
      const msg = `HLS error: ${data.type} / ${data.details}${data.fatal ? " (fatal)" : ""}`;
      setError(msg);
      if (data.fatal) {
        onFatalError?.({ type: data.type, details: data.details });
      }
    };

    hls.on(Hls.Events.ERROR, onError);

    return () => {
      // Stop recording if component is unmounted.
      if (mediaRecorderRef.current && isRecording) {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }

      hls.off(Hls.Events.ERROR, onError);
      hls.destroy();
      hlsRef.current = null;
    };
  }, [manifestUrl, onFatalError]); // eslint-disable-line react-hooks/exhaustive-deps

  const onChangeAudioTrack = (id: number) => {
    const anyHls = hlsRef.current as any;
    if (!anyHls) return;
    setSelectedAudioTrackId(id);
    anyHls.audioTrack = id;
  };

  const onChangeSubtitleTrack = (id: number | null) => {
    const anyHls = hlsRef.current as any;
    if (!anyHls) return;
    // Convention: -1 disables subtitles in hls.js.
    const nextId = id == null ? -1 : id;
    setSelectedSubtitleTrackId(nextId);
    anyHls.subtitleTrack = nextId;
  };

  // Keyboard shortcuts while player is mounted:
  // - Space: play/pause
  // - F: fullscreen
  // - I: picture-in-picture
  // - R: start/stop recording
  // - M: mute/unmute
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || (target as any)?.isContentEditable) return;

      if (e.key === " " || e.code === "Space") {
        e.preventDefault();
        const v = videoRef.current;
        if (v) {
          if (v.paused) v.play().catch(() => {});
          else v.pause();
        }
      }
      if (e.key.toLowerCase() === "f") void toggleFullscreen();
      if (e.key.toLowerCase() === "i") void togglePiP();
      if (e.key.toLowerCase() === "r") toggleRecording();
      if (e.key.toLowerCase() === "m") {
        const v = videoRef.current;
        if (v) v.muted = !v.muted;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isRecording]);

  return (
    <div className="playerWrap">
      <video ref={videoRef} controls playsInline className="playerVideo" />

      <div className="playerControlBar">
        <div className="playerControlLeft">
          <button className="ghostBtn" type="button" onClick={() => void togglePiP()}>
            PiP
          </button>
          <button className="ghostBtn" type="button" onClick={() => void toggleFullscreen()}>
            Fullscreen
          </button>
          <button className="accentBtn" type="button" onClick={toggleRecording} disabled={isRecording ? false : !canRecord}>
            {isRecording ? "Stop Rec" : "Record"}
          </button>
        </div>
        {recordError ? <div className="playerError">{recordError}</div> : null}
      </div>

      {audioTracks.length > 0 ? (
        <div className="playerTrackRow">
          <div className="playerTrackLabel">Audio</div>
          <select
            className="playerSelect"
            value={selectedAudioTrackId ?? ""}
            onChange={(e) => onChangeAudioTrack(Number(e.target.value))}
          >
            {audioTracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {subtitleTracks.length > 0 ? (
        <div className="playerTrackRow">
          <div className="playerTrackLabel">Subtitles</div>
          <select
            className="playerSelect"
            value={selectedSubtitleTrackId ?? -1}
            onChange={(e) => {
              const v = Number(e.target.value);
              onChangeSubtitleTrack(v === -1 ? null : v);
            }}
          >
            <option value={-1}>Off</option>
            {subtitleTracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {error ? <div className="playerError">{error}</div> : null}
    </div>
  );
}

