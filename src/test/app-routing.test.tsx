import { QueryClient } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  rootRouteId,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppFrame } from "@/components/forensics/shared";
import { ForensicReportModal } from "@/components/forensics/ForensicReportModal";
import { ReferenceComparator } from "@/components/forensics/ReferenceComparator";
import { SeeThroughOverlay } from "@/components/forensics/SeeThroughOverlay";
import { ForensicLab } from "@/components/forensics/ForensicLab";
import * as canvasForensics from "@/services/canvasForensics";
import { banknotes } from "@/data/cbeDatabase";
import { verifyCatalogPrefix } from "@/services/catalogVerifier";
import { routeTree } from "@/routeTree.gen";
import { Route as AudioRoute } from "@/routes/audio";

// Match routes without running loaders or rendering: loaders may need a server or
// network the test run lacks, and jsdom never loads the stylesheets React waits on.
describe("App routing", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, String(value));
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
        clear: () => {
          store.clear();
        },
      },
    });
    delete document.documentElement.dataset["theme"];
  });

  it.each(["/", "/catalog", "/audio", "/methodology"])(
    "matches a page for %s instead of falling back to not found",
    (path) => {
      const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

      const matches = router.matchRoutes(path);

      expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);
    },
  );

  it("toggles between Dark Mode and Bright Papyrus Mode and persists to localStorage", async () => {
    const root = createRootRoute({
      component: () => (
        <AppFrame>
          <div>lab</div>
        </AppFrame>
      ),
    });
    const index = createRoute({ getParentRoute: () => root, path: "/" });
    const testTree = root.addChildren([index]);
    const router = createRouter({
      routeTree: testTree,
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });

    render(<RouterProvider router={router} />);

    const toggle = await screen.findByRole("button", { name: /التبديل إلى الوضع النهاري/i });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(document.documentElement.dataset["theme"]).toBe("dark");

    fireEvent.click(toggle);

    await waitFor(() => {
      expect(document.documentElement.dataset["theme"]).toBe("light");
      expect(window.localStorage.getItem("egp-forensic-theme")).toBe("light");
      expect(screen.getByRole("button", { name: /التبديل إلى الوضع الليلي/i })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });
  });

  it("renders the official QDE ForensicReportModal with all sections and triggers print", async () => {
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});
    const fakeHash = "a4f9" + "0".repeat(60);
    const note = banknotes.find((b) => b.id === "10-paper")!;
    const catalogCheck = verifyCatalogPrefix({ banknoteId: "10-paper", rawPrefix: "526/ف" });

    const root = createRootRoute({
      component: () => (
        <ForensicReportModal
          evidence={{
            original: "data:image/png;base64,iVBORw0KGgo=",
            hash: fakeHash,
            canvas: {} as HTMLCanvasElement,
            metrics: {
              sharpness: 165.4,
              luminance: 132.5,
              glare: 1.2,
              aspectRatio: 2.14,
              variance: 1840.2,
              skewness: -0.12,
              kurtosis: 2.85,
              entropy: 7.15,
              moire: 0.04,
              quality: "good",
            },
            edges: "",
            luminanceMap: "",
            ela: "",
            name: "10_egp_front.jpg",
            synthetic: false,
            lightingMode: "standard",
          }}
          classification={{
            id: "10-paper",
            confidence: 0.94,
            probabilities: [{ id: "10-paper", score: 0.94 }],
            source: "model",
            note: "",
          }}
          decision={{
            verdict: "good_signs",
            score: 88,
            visualScore: 84,
            manualScore: 100,
            headline: "مرجح أنها حقيقية بنسبة 88%",
            reasons: ["تطابق بصري وأمني مرتفع."],
          }}
          selected={note}
          tactileItems={[
            { label: "الخامة (Substrate Material)", detail: "" },
            { label: "الطباعة البارزة (Tactile Intaglio Relief)", detail: "" },
            { label: "تفاعل الإمالة والضوء (Optical & Tilt Check)", detail: "" },
          ]}
          tactileChecks={["yes", "yes", "yes"]}
          safetyReport={{
            overallScore: 86,
            lightingMode: "standard",
            structural: { title: "", en: "", score: 85, status: "verified", detail: "", matchedAssets: [] },
            printQuality: { title: "", en: "", score: 88, status: "verified", detail: "", matchedAssets: [], laplacianVariance: 165.4, highFreqRatio: 0.64 },
            colorFluorescent: { title: "", en: "", score: 84, status: "verified", detail: "", matchedAssets: [], redFibers: 4, blueFibers: 3, sparkDetected: true, uvActive: false },
            verifiedFeatures: [],
          }}
          catalogCheck={catalogCheck}
          serialTampering={{
            tampered: true,
            serialTamperingScore: 84,
            elaRatio: 3.4,
            noiseRatio: 4.1,
            statusLabel: "اشتباه في كشط أو تلاعب موضعي بالسيريال",
            detail: "رُصد تباين حاد في مستوى خطأ الضغط.",
            checkedRegionCount: 4,
          }}
          ocrDetected={true}
          issueYear="2020"
          governorName="طارق عامر"
          supportingShotsCount={2}
          onClose={() => {}}
          onExportText={() => {}}
          onSpeak={() => {}}
        />
      ),
    });
    const index = createRoute({ getParentRoute: () => root, path: "/" });
    const methodology = createRoute({ getParentRoute: () => root, path: "/methodology" });
    const router = createRouter({
      routeTree: root.addChildren([index, methodology]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });

    render(<RouterProvider router={router} />);

    expect(await screen.findByText("مختبر مليونير للفحص الجنائي للعملات")).toBeInTheDocument();
    expect(screen.getByText("MLN-2026-A4F9")).toBeInTheDocument();
    expect(screen.getByText(`SHA-256: ${fakeHash}`)).toBeInTheDocument();
    expect(screen.getByText("مرجح أنها حقيقية بنسبة 88%")).toBeInTheDocument();
    expect(screen.getByText(/526\/ف/)).toBeInTheDocument();
    expect(screen.getByText("اشتباه في كشط أو تلاعب موضعي بالسيريال")).toBeInTheDocument();
    expect(screen.getByText("3.40x / 4.10x (84%)")).toBeInTheDocument();
    expect(screen.getByText("مقروء تلقائياً (OCR)")).toBeInTheDocument();
    expect(screen.getByText("165.40")).toBeInTheDocument();
    expect(screen.getByAltText("دليل الفحص الجنائي — MLN-2026-A4F9")).toHaveAttribute(
      "src",
      "data:image/png;base64,iVBORw0KGgo=",
    );

    fireEvent.click(screen.getByRole("button", { name: /طباعة \/ حفظ PDF/i }));
    expect(printSpy).toHaveBeenCalledTimes(1);
    printSpy.mockRestore();
  });

  it("synchronizes magnifying loupe coordinates across sample and official reference images", () => {
    render(
      <ReferenceComparator
        sampleSrc="data:image/png;base64,iVBORw0KGgo="
        banknoteId="10-paper"
        preferredSide="front"
        denominationLabel="10 جنيه ورقي"
      />,
    );

    const sampleStage = screen.getByTestId("comparator-sample-stage");
    const refImg = screen.getByAltText("العينة المرجعية الأصلية — 10 جنيه ورقي");
    expect(refImg.getAttribute("src")).toContain("/reference_notes/010_egp_paper/");

    Object.defineProperty(sampleStage, "getBoundingClientRect", {
      value: () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100 }),
    });

    const pointerMoveEvent = new MouseEvent("pointermove", {
      bubbles: true,
      clientX: 50,
      clientY: 25,
    });
    fireEvent(sampleStage, pointerMoveEvent);

    const sampleLoupe = screen.getByTestId("sample-loupe");
    const refLoupe = screen.getByTestId("ref-loupe");
    expect(sampleLoupe).toHaveStyle({ left: "25%", top: "25%" });
    expect(refLoupe).toHaveStyle({ left: "25%", top: "25%" });
    expect(screen.getByText(/X: 25% • Y: 25% • 3x/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "4x" }));
    expect(screen.getByText(/X: 25% • Y: 25% • 4x/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /إخفاء العدسة/i }));
    expect(screen.queryByTestId("sample-loupe")).not.toBeInTheDocument();
  });

  it("renders SeeThroughOverlay with mirrored back layer, opacity, alignment nudge, and blend toggles", () => {
    render(
      <SeeThroughOverlay
        frontSrc="data:image/png;base64,FRONT"
        backSrc="data:image/png;base64,BACK"
      />,
    );

    const backImg = screen.getByTestId("overlay-back-img");
    expect(backImg).toHaveStyle({
      opacity: "0.5",
      mixBlendMode: "normal",
      transform: "translate(0px, 0px) scaleX(-1)",
    });

    fireEvent.change(screen.getByLabelText("شفافية الوجه الخلفي"), { target: { value: "75" } });
    expect(backImg).toHaveStyle({ opacity: "0.75" });

    fireEvent.change(screen.getByLabelText("إزاحة أفقية X"), { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: "تحريك للأسفل" }));
    expect(backImg).toHaveStyle({ transform: "translate(6px, 1px) scaleX(-1)" });

    fireEvent.click(screen.getByRole("button", { name: /إبراز الفروق/i }));
    expect(backImg).toHaveStyle({ mixBlendMode: "difference" });

    fireEvent.click(screen.getByRole("button", { name: /إعادة ضبط المحاذاة/i }));
    expect(backImg).toHaveStyle({
      opacity: "0.5",
      transform: "translate(0px, 0px) scaleX(-1)",
    });
  });

  it("enables See-Through Overlay only after uploading both Front and Back shots and resets cleanly", async () => {
    const mockEvidence = (
      label: string,
      lightingMode: "standard" | "transmitted" | "uv" = "standard",
    ): canvasForensics.Evidence => ({
      name: `${label}.png`,
      hash: `hash-${label}`,
      synthetic: false,
      lightingMode,
      original: `data:image/png;base64,${label}`,
      edges: `data:image/png;base64,${label}-edges`,
      luminanceMap: `data:image/png;base64,${label}-lum`,
      ela: `data:image/png;base64,${label}-ela`,
      canvas: document.createElement("canvas"),
      metrics: {
        sharpness: 160,
        luminance: 145,
        glare: 1.2,
        aspectRatio: 2.0,
        variance: 1200,
        skewness: 0.1,
        kurtosis: 2.8,
        entropy: 6.5,
        moire: 0.05,
        quality: "good",
      },
    });

    const processSpy = vi
      .spyOn(canvasForensics, "processEvidence")
      .mockImplementation(async (file, _synthetic, lighting) =>
        mockEvidence(file.name, lighting),
      );

    const rootRoute = createRootRoute();
    const indexRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/",
      component: ForensicLab,
    });
    const methodologyRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/methodology",
      component: () => <div>methodology</div>,
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([indexRoute, methodologyRoute]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    await router.load();

    render(<RouterProvider router={router} />);

    const overlayBtn = screen.getByRole("button", { name: /مطابقة الوجهين \(Overlay\)/i });
    expect(overlayBtn).toBeDisabled();

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: { files: [new File(["front"], "front.png", { type: "image/png" })] },
    });

    await waitFor(() => {
      expect(screen.getByAltText("صورة الدليل المختارة")).toHaveAttribute(
        "src",
        "data:image/png;base64,front.png",
      );
    });
    expect(overlayBtn).toBeDisabled();

    fireEvent.click(screen.getByRole("tab", { name: /الوجه الخلفي/i }));
    fireEvent.change(fileInput, {
      target: { files: [new File(["back"], "back.png", { type: "image/png" })] },
    });

    await waitFor(() => {
      expect(overlayBtn).not.toBeDisabled();
    });

    fireEvent.click(overlayBtn);
    expect(screen.getByTestId("see-through-stage")).toBeInTheDocument();
    expect(screen.getByTestId("overlay-back-img")).toHaveAttribute(
      "src",
      "data:image/png;base64,back.png",
    );

    fireEvent.click(screen.getByRole("button", { name: /الدليل الأصلي/i }));
    expect(screen.queryByTestId("see-through-stage")).not.toBeInTheDocument();

    fireEvent.click(overlayBtn);
    expect(screen.getByTestId("see-through-stage")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /مسح الدليل/i }));
    expect(screen.queryByTestId("see-through-stage")).not.toBeInTheDocument();
    expect(overlayBtn).toBeDisabled();

    processSpy.mockRestore();
  }, 15000);

  it("switches to Simulated UV & Multispectral Inspector with under UV.png reference card", async () => {
    const processSpy = vi
      .spyOn(canvasForensics, "processEvidence")
      .mockImplementation(async (file, _synthetic, lightingMode = "standard") => ({
        name: file.name,
        hash: "hash-uv",
        synthetic: false,
        lightingMode,
        original: "data:image/png;base64,UVBASE",
        edges: "data:image/png;base64,UVEDGES",
        luminanceMap: "data:image/png;base64,UVLUM",
        ela: "data:image/png;base64,UVELA",
        canvas: document.createElement("canvas"),
        metrics: {
          sharpness: 165,
          luminance: 140,
          glare: 1.0,
          aspectRatio: 2.0,
          variance: 1100,
          skewness: 0.1,
          kurtosis: 2.8,
          entropy: 6.4,
          moire: 0.04,
          quality: "good",
        },
      }));

    const rootRoute = createRootRoute();
    const indexRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/",
      component: ForensicLab,
    });
    const methodologyRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/methodology",
      component: () => <div>methodology</div>,
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([indexRoute, methodologyRoute]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    await router.load();

    render(<RouterProvider router={router} />);

    const uvBtn = screen.getByRole("button", { name: /إضاءة UV/i });
    expect(uvBtn).toBeDisabled();

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: { files: [new File(["note"], "note.png", { type: "image/png" })] },
    });

    await waitFor(() => expect(uvBtn).not.toBeDisabled());
    fireEvent.click(uvBtn);

    expect(screen.getByTestId("uv-spectral-inspector")).toBeInTheDocument();
    expect(screen.getByText("365nm UV SIMULATION")).toBeInTheDocument();
    const uvRefImg = screen.getByAltText("الاستجابة للأشعة فوق البنفسجية (UV)");
    expect(uvRefImg.getAttribute("src")).toContain("/universal_safety_marks/under%20UV.png");

    fireEvent.click(screen.getByRole("button", { name: /HSV Mask/i }));
    expect(screen.getByText("HSV FLUORESCENCE MASK")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Blue\/Red Channel/i }));
    expect(screen.getByText("BLUE/RED CHANNEL ISOLATION")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /الدليل الأصلي/i }));
    expect(screen.queryByTestId("uv-spectral-inspector")).not.toBeInTheDocument();

    processSpy.mockRestore();
  }, 15000);

  it("enables Pair Banknote Comparator, detects duplicate serials, and switches modes cleanly", async () => {
    const processSpy = vi
      .spyOn(canvasForensics, "processEvidence")
      .mockImplementation(async (file, _synthetic, lightingMode = "standard") => ({
        name: file.name,
        hash: `hash-${file.name}`,
        synthetic: false,
        lightingMode,
        original: `data:image/png;base64,${file.name}`,
        edges: "data:image/png;base64,E",
        luminanceMap: "data:image/png;base64,L",
        ela: "data:image/png;base64,ELA",
        canvas: document.createElement("canvas"),
        metrics: {
          sharpness: 170,
          luminance: 145,
          glare: 1.0,
          aspectRatio: 2.1,
          variance: 1200,
          skewness: 0.1,
          kurtosis: 2.8,
          entropy: 6.5,
          moire: 0.04,
          quality: "good",
        },
      }));

    const rootRoute = createRootRoute();
    const indexRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/",
      component: ForensicLab,
    });
    const methodologyRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/methodology",
      component: () => <div>methodology</div>,
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([indexRoute, methodologyRoute]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    await router.load();

    render(<RouterProvider router={router} />);

    const pairBtn = screen.getByRole("button", { name: /مقارنة ورقتين \(Pair Check\)/i });
    expect(pairBtn).toBeDisabled();

    const mainInput = screen.getByLabelText("تحميل صورة الدليل") as HTMLInputElement;
    fireEvent.change(mainInput, {
      target: { files: [new File(["noteA"], "noteA.png", { type: "image/png" })] },
    });

    await waitFor(() => expect(pairBtn).not.toBeDisabled());
    fireEvent.click(pairBtn);

    expect(screen.getByTestId("pair-comparator")).toBeInTheDocument();

    const secondInput = screen.getByLabelText("رفع الورقة الثانية للمقارنة") as HTMLInputElement;
    fireEvent.change(secondInput, {
      target: { files: [new File(["noteB"], "noteB.png", { type: "image/png" })] },
    });

    await waitFor(() => expect(screen.getByTestId("pair-serial-alert")).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText("بريفكس العينة الأولى"), { target: { value: "526/ف" } });
    fireEvent.change(screen.getByLabelText("الرقم المسلسل للعينة الأولى"), { target: { value: "3045000" } });
    fireEvent.change(screen.getByLabelText("بريفكس العينة الثانية"), { target: { value: "526/ف" } });
    fireEvent.change(screen.getByLabelText("الرقم المسلسل للعينة الثانية"), { target: { value: "3045000" } });

    expect(screen.getByTestId("pair-serial-alert")).toHaveTextContent(
      "تزوير مؤكد — تطابق الرقم المسلسل في عينتين مختلفتين (مطبوعات متكررة)",
    );
    expect(screen.getByText("CIELAB ΔE")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /الدليل الأصلي/i }));
    expect(screen.queryByTestId("pair-comparator")).not.toBeInTheDocument();

    processSpy.mockRestore();
  }, 15000);

  it("renders Low-Vision /audio route with oversized controls, 4 personas, and Test Voice button", async () => {
    const AudioPage = AudioRoute.options.component!;
    const root = createRootRoute({
      component: () => (
        <AppFrame>
          <AudioPage />
        </AppFrame>
      ),
    });
    const index = createRoute({ getParentRoute: () => root, path: "/" });
    const catalog = createRoute({ getParentRoute: () => root, path: "/catalog" });
    const audio = createRoute({ getParentRoute: () => root, path: "/audio" });
    const methodology = createRoute({ getParentRoute: () => root, path: "/methodology" });
    const router = createRouter({
      routeTree: root.addChildren([index, catalog, audio, methodology]),
      history: createMemoryHistory({ initialEntries: ["/audio"] }),
    });
    await router.load();
    render(<RouterProvider router={router} />);

    expect(await screen.findByRole("button", { name: /التقاط أو اختيار صورة العملة/i })).toHaveClass(
      "low-vision-action",
    );
    expect(screen.getByRole("button", { name: /تجربة الصوت/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /وضع تعدد العملات/i })).toBeInTheDocument();
    const voiceSelect = screen.getByLabelText("اختيار الصوت") as HTMLSelectElement;
    expect(voiceSelect.options.length).toBe(4);
  });
});
