import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PackageSearchPanel } from "@/components/admin/package-search-panel";

const zxingState = vi.hoisted(() => ({
  videoCallback: null as
    | ((result: { getText: () => string } | undefined, error?: unknown, controls?: unknown) => void)
    | null,
  stopControls: vi.fn(),
  decodeImage: vi.fn(),
}));

vi.mock("@zxing/browser", () => ({
  BarcodeFormat: {
    CODE_128: 1,
    CODE_39: 2,
    EAN_13: 3,
    EAN_8: 4,
    QR_CODE: 5,
  },
  BrowserMultiFormatReader: class {
    possibleFormats: number[] = [];

    decodeFromStream(
      _stream: MediaStream,
      _video: HTMLVideoElement,
      callback: typeof zxingState.videoCallback,
    ) {
      zxingState.videoCallback = callback;
      return Promise.resolve({ stop: zxingState.stopControls });
    }

    decodeFromImageUrl(source: string) {
      return zxingState.decodeImage(source);
    }
  },
}));

const apiResponse = {
  success: true,
  data: {
    results: [],
    matchType: "exact",
    isAmbiguous: false,
    distinctCustomers: [],
    windowMonths: 2,
    includeAllHistory: true,
    excludedByWindowCount: 0,
    lastSyncedAt: null,
  },
};
let activeApiResponse: unknown = apiResponse;

let roots: Array<{ root: Root; container: HTMLDivElement }> = [];
let mediaDescriptor: PropertyDescriptor | undefined;
let playDescriptor: PropertyDescriptor | undefined;
let getUserMediaMock: ReturnType<typeof vi.fn>;
let trackStop: ReturnType<typeof vi.fn>;
let fetchMock: ReturnType<typeof vi.fn>;

function renderPanel() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push({ root, container });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  act(() => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <PackageSearchPanel />
      </QueryClientProvider>,
    );
  });
  return container;
}

async function waitForCondition(predicate: () => boolean) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for barcode scanner state.");
}

async function openCamera(container: HTMLElement) {
  const button = Array.from(container.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === "Buka",
  );
  expect(button).toBeDefined();
  await act(async () => {
    button!.click();
  });
  await waitForCondition(() => zxingState.videoCallback !== null);
}

function emitBarcode(code: string) {
  const callback = zxingState.videoCallback;
  expect(callback).not.toBeNull();
  callback!({ getText: () => code });
}

describe("admin barcode search inputs", () => {
  beforeEach(() => {
    roots = [];
    activeApiResponse = apiResponse;
    localStorage.clear();
    zxingState.videoCallback = null;
    zxingState.stopControls.mockReset();
    zxingState.decodeImage.mockReset();
    zxingState.decodeImage.mockRejectedValue(new Error("No barcode found"));

    trackStop = vi.fn();
    const stream = { getTracks: () => [{ stop: trackStop }] } as unknown as MediaStream;
    getUserMediaMock = vi.fn().mockResolvedValue(stream);
    mediaDescriptor = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: getUserMediaMock },
    });
    Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
    Object.defineProperty(window, "BarcodeDetector", {
      configurable: true,
      value: undefined,
    });
    playDescriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "play");
    Object.defineProperty(HTMLMediaElement.prototype, "play", {
      configurable: true,
      value: vi.fn().mockResolvedValue(undefined),
    });
    fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify(activeApiResponse), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(async () => {
    for (const { root, container } of roots) {
      await act(async () => root.unmount());
      container.remove();
    }
    if (mediaDescriptor) {
      Object.defineProperty(navigator, "mediaDevices", mediaDescriptor);
    } else {
      Reflect.deleteProperty(navigator, "mediaDevices");
    }
    if (playDescriptor) {
      Object.defineProperty(HTMLMediaElement.prototype, "play", playDescriptor);
    } else {
      Reflect.deleteProperty(HTMLMediaElement.prototype, "play");
    }
    vi.unstubAllGlobals();
  });

  it("uses the same search submit path for a camera scan as Enter", async () => {
    const container = renderPanel();
    await openCamera(container);
    expect(getUserMediaMock).toHaveBeenCalledWith({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });

    await act(async () => {
      emitBarcode(" ab123\r\n");
    });
    await waitForCondition(() => fetchMock.mock.calls.length === 1);
    expect(
      new URL(String(fetchMock.mock.calls[0]?.[0]), location.href).searchParams.get("resi"),
    ).toBe("AB123");

    const input = container.querySelector("input[type='text']") as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, "xy789");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await waitForCondition(() => fetchMock.mock.calls.length === 2);
    expect(
      new URL(String(fetchMock.mock.calls[1]?.[0]), location.href).searchParams.get("resi"),
    ).toBe("XY789");
  });

  it("renders group search summary and missing-ID warning", async () => {
    const makePackage = (id: string, customerName: string) => ({
      id,
      resi: `GROUP-${id}`,
      customerName,
      packageNumber: null,
      serviceType: "Jastip Pelni",
      route: "Surabaya → Manokwari",
      warehouseLocation: "Surabaya",
      warehouseArrivedAt: "2026-12-02",
      lastUpdated: "2026-12-03",
      status: "Sudah Diterima di Gudang",
      arrivedAtDestination: false,
      pickedUp: false,
      weight: null,
      realWeight: null,
      volumeWeight: null,
      billableWeight: null,
      price: null,
      notes: null,
      sourceId: "tracking",
      sourceName: "Tracking",
      sourceType: "postgres_tracking",
      syncedAt: "2026-12-03T00:00:00.000Z",
    });
    activeApiResponse = {
      success: true,
      data: {
        ...apiResponse.data,
        results: [makePackage("1", "Anya Putri"), makePackage("2", "Anya Putri")],
        matchType: "group",
        groupInfo: {
          requestedCount: 3,
          foundCount: 2,
          missingIds: [3],
          truncated: false,
        },
      },
    };
    const container = renderPanel();
    const input = container.querySelector("input[type='text']") as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, "JAJ-GRUP-1-2-3");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    await waitForCondition(() => container.textContent?.includes("Grup: 2 paket") ?? false);
    expect(container.textContent).toContain("Grup: 2 paket · Anya Putri · Jastip Pelni");
    expect(container.textContent).toContain("1 dari 3 paket dalam grup tidak ditemukan");
  });

  it("ignores duplicate camera reads within 1.5 seconds and stops the camera on close", async () => {
    const container = renderPanel();
    await openCamera(container);
    await act(async () => {
      emitBarcode("DUPLICATE-123");
      emitBarcode("DUPLICATE-123");
    });
    await waitForCondition(() => fetchMock.mock.calls.length === 1);
    await waitForCondition(() => trackStop.mock.calls.length > 0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(trackStop).toHaveBeenCalledTimes(1);
    expect(zxingState.stopControls).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it("stops camera tracks when the modal is closed manually", async () => {
    const container = renderPanel();
    await openCamera(container);
    const closeButton = container.querySelector(
      '[role="dialog"] button[aria-label="Tutup kamera"]',
    ) as HTMLButtonElement;
    await act(async () => {
      closeButton.click();
    });
    expect(trackStop).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it("shows a clear permission error and keeps manual search available", async () => {
    getUserMediaMock.mockRejectedValue(
      Object.assign(new Error("Camera permission denied"), { name: "NotAllowedError" }),
    );
    const container = renderPanel();
    const cameraButton = Array.from(container.querySelectorAll("button")).find(
      (candidate) => candidate.textContent?.trim() === "Buka",
    );
    await act(async () => {
      cameraButton!.click();
    });
    await waitForCondition(() => container.textContent?.includes("Izin kamera ditolak") ?? false);
    expect(container.querySelector("input[type='text']")).not.toBeNull();

    const input = container.querySelector("input[type='text']") as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, "manual-123");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await waitForCondition(() => fetchMock.mock.calls.length === 1);
    expect(
      new URL(String(fetchMock.mock.calls[0]?.[0]), location.href).searchParams.get("resi"),
    ).toBe("MANUAL-123");
  });

  it("submits a barcode decoded from an uploaded image", async () => {
    zxingState.decodeImage.mockResolvedValue({ getText: () => "image-12345" });
    const container = renderPanel();
    const fileInput = container.querySelector("input[type='file']") as HTMLInputElement;
    const file = new File(["barcode image"], "package.jpg", { type: "image/jpeg" });
    await act(async () => {
      Object.defineProperty(fileInput, "files", { configurable: true, value: [file] });
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await waitForCondition(() => fetchMock.mock.calls.length === 1);
    expect(zxingState.decodeImage).toHaveBeenCalledWith(expect.stringContaining("data:image/jpeg"));
    expect(
      new URL(String(fetchMock.mock.calls[0]?.[0]), location.href).searchParams.get("resi"),
    ).toBe("IMAGE-12345");
  });

  it("shows the requested message when an uploaded image has no readable barcode", async () => {
    const container = renderPanel();
    const fileInput = container.querySelector("input[type='file']") as HTMLInputElement;
    const file = new File(["not a barcode"], "package.jpg", { type: "image/jpeg" });
    await act(async () => {
      Object.defineProperty(fileInput, "files", { configurable: true, value: [file] });
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await waitForCondition(
      () =>
        container.textContent?.includes(
          "Barcode tidak terbaca. Coba foto lebih dekat dan terang, atau ketik manual.",
        ) ?? false,
    );
    expect(zxingState.decodeImage).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
