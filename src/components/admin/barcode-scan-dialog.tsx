import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { createNativeBarcodeDetector, createZxingBarcodeReader } from "@/lib/barcode-reader";

function getCameraErrorMessage(error: unknown): string {
  const name = error && typeof error === "object" && "name" in error ? String(error.name) : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Izin kamera ditolak. Izinkan kamera, atau gunakan upload gambar maupun input manual.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "Kamera tidak ditemukan. Gunakan upload gambar atau input manual.";
  }
  return "Kamera tidak dapat dibuka. Gunakan upload gambar atau input manual.";
}

export function BarcodeScanDialog({
  onClose,
  onDetected,
}: {
  onClose: () => void;
  onDetected: (code: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onCloseRef = useRef(onClose);
  const onDetectedRef = useRef(onDetected);
  const [errorMessage, setErrorMessage] = useState("");
  onCloseRef.current = onClose;
  onDetectedRef.current = onDetected;

  useEffect(() => {
    let active = true;
    let stream: MediaStream | null = null;
    let animationFrame = 0;
    let controls: { stop: () => void } | null = null;

    const stopCamera = () => {
      if (animationFrame) cancelAnimationFrame(animationFrame);
      try {
        controls?.stop();
      } catch (error: unknown) {
        console.warn("Could not stop barcode scanner controls:", error);
      }
      controls = null;
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
      if (videoRef.current) videoRef.current.srcObject = null;
    };

    const startCamera = async () => {
      const localHost = ["localhost", "127.0.0.1", "::1"].includes(location.hostname);
      if (!window.isSecureContext && !localHost) {
        setErrorMessage(
          "Scan kamera hanya tersedia melalui HTTPS. Gunakan upload gambar atau input manual.",
        );
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setErrorMessage(
          "Browser ini tidak mendukung kamera. Gunakan upload gambar atau input manual.",
        );
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        const video = videoRef.current;
        if (!video) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        video.srcObject = stream;
        await video.play();

        const detector = await createNativeBarcodeDetector();
        if (!active) return;
        if (detector) {
          let detectionInProgress = false;
          const scanFrame = async () => {
            if (!active) return;
            if (!detectionInProgress && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
              detectionInProgress = true;
              try {
                const [barcode] = await detector.detect(video);
                if (barcode?.rawValue) onDetectedRef.current(barcode.rawValue);
              } catch {
                if (active) {
                  setErrorMessage(
                    "Kamera tidak dapat membaca barcode ini. Gunakan upload gambar atau input manual.",
                  );
                  stopCamera();
                  return;
                }
              } finally {
                detectionInProgress = false;
              }
            }
            if (active) animationFrame = requestAnimationFrame(scanFrame);
          };
          animationFrame = requestAnimationFrame(scanFrame);
          return;
        }

        const reader = await createZxingBarcodeReader();
        if (!active) return;
        const scannerControls = await reader.decodeFromStream(stream, video, (result) => {
          if (result?.getText()) onDetectedRef.current(result.getText());
        });
        if (active) {
          controls = scannerControls;
        } else {
          scannerControls.stop();
          stream?.getTracks().forEach((track) => track.stop());
        }
      } catch (error: unknown) {
        stopCamera();
        if (active) setErrorMessage(getCameraErrorMessage(error));
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") onCloseRef.current();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    document.addEventListener("keydown", handleKeyDown);
    void startCamera();

    return () => {
      active = false;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      document.removeEventListener("keydown", handleKeyDown);
      stopCamera();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-3 sm:p-6">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="barcode-camera-title"
        className="w-full max-w-xl rounded-2xl border border-border bg-card p-4 shadow-2xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="barcode-camera-title" className="text-lg font-extrabold">
              Scan Kamera
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Arahkan kamera belakang ke barcode paket.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-bold hover:bg-muted"
            aria-label="Tutup kamera"
          >
            <X className="size-4" />
            Tutup
          </button>
        </div>
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          aria-label="Pratinjau kamera barcode"
          className="mt-4 max-h-[60vh] w-full rounded-xl bg-black object-contain"
        />
        {errorMessage && (
          <p
            role="alert"
            className="mt-3 rounded-xl bg-destructive/10 p-3 text-sm text-destructive"
          >
            {errorMessage}
          </p>
        )}
      </section>
    </div>
  );
}
