import { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import PdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker';
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  FolderOpen,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Printer,
  RotateCw,
  Search,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import type { PdfDocumentPayload } from '@shared/types';

if (!pdfjsLib.GlobalWorkerOptions.workerPort) {
  pdfjsLib.GlobalWorkerOptions.workerPort = new PdfWorker();
}

interface PdfViewerPageProps {
  initialPdf?: PdfDocumentPayload | null;
  onClearInitialPdf?: () => void;
}

interface SearchMatch {
  pageNumber: number;
  snippet: string;
}

export function PdfViewerPage({ initialPdf, onClearInitialPdf }: PdfViewerPageProps) {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [scale, setScale] = useState(1.25);
  const [fitMode, setFitMode] = useState<'custom' | 'width' | 'page'>('width');
  const [rotation, setRotation] = useState(0);
  const [showThumbnails, setShowThumbnails] = useState(true);
  const [thumbnails, setThumbnails] = useState<Record<number, string>>({});

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Search state
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [matches, setMatches] = useState<SearchMatch[]>([]);
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [searching, setSearching] = useState(false);

  // Fullscreen state
  const [isFullscreen, setIsFullscreen] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewportAreaRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const loadPdfFromBytes = useCallback(async (payload: PdfDocumentPayload) => {
    setLoading(true);
    setError(null);
    setThumbnails({});
    setMatches([]);
    setSearchQuery('');

    try {
      // Clone bytes so PDF.js worker transfer doesn't detach caller buffer
      const copy = new Uint8Array(payload.data);
      const loadingTask = pdfjsLib.getDocument({ data: copy });
      const doc = await loadingTask.promise;
      setPdfDoc(doc);
      setFileName(payload.fileName);
      setNumPages(doc.numPages);
      setCurrentPage(1);
      setPageInput('1');
      setRotation(0);
      setFitMode('width');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load PDF document.');
      setPdfDoc(null);
      setNumPages(0);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!initialPdf) return;
    void loadPdfFromBytes(initialPdf);
    onClearInitialPdf?.();
  }, [initialPdf, loadPdfFromBytes, onClearInitialPdf]);

  async function handleOpenFile() {
    setError(null);
    try {
      const res = await window.billingApi.openPdfDialog();
      if (!res.canceled) {
        await loadPdfFromBytes(res);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open PDF file.');
    }
  }

  // Render active page
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current || !viewportAreaRef.current) return;
    let cancelled = false;

    async function renderPage() {
      if (!pdfDoc || !canvasRef.current || !viewportAreaRef.current) return;

      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
      }

      const page = await pdfDoc.getPage(currentPage);
      if (cancelled) return;

      const baseViewport = page.getViewport({ scale: 1, rotation });
      const area = viewportAreaRef.current;
      let effectiveScale = scale;

      if (fitMode === 'width') {
        const availW = Math.max(320, area.clientWidth - 48);
        effectiveScale = availW / baseViewport.width;
      } else if (fitMode === 'page') {
        const availW = Math.max(320, area.clientWidth - 48);
        const availH = Math.max(320, area.clientHeight - 48);
        effectiveScale = Math.min(availW / baseViewport.width, availH / baseViewport.height);
      }

      const outputScale = window.devicePixelRatio || 1;
      const viewport = page.getViewport({ scale: effectiveScale, rotation });
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      canvas.width = Math.floor(viewport.width * outputScale);
      canvas.height = Math.floor(viewport.height * outputScale);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;

      const transform = outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined;
      const task = page.render({
        canvasContext: ctx,
        viewport,
        transform
      });
      renderTaskRef.current = task;

      try {
        await task.promise;
      } catch (err) {
        if ((err as { name?: string })?.name !== 'RenderingCancelledException') {
          setError(err instanceof Error ? err.message : 'Page render failed');
        }
      }
    }

    void renderPage();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, currentPage, scale, fitMode, rotation]);

  // Lazy-render thumbnails in background without blocking main thread
  useEffect(() => {
    if (!pdfDoc || !showThumbnails) return;
    let cancelled = false;

    async function generateThumbnails() {
      if (!pdfDoc) return;
      const maxThumbs = Math.min(pdfDoc.numPages, 100);
      for (let i = 1; i <= maxThumbs; i++) {
        if (cancelled) return;
        const page = await pdfDoc.getPage(i);
        if (cancelled) return;
        const vp = page.getViewport({ scale: 0.22 });
        const off = document.createElement('canvas');
        off.width = Math.floor(vp.width);
        off.height = Math.floor(vp.height);
        const ctx = off.getContext('2d');
        if (!ctx) continue;
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        if (cancelled) return;
        const url = off.toDataURL('image/png');
        setThumbnails((prev) => ({ ...prev, [i]: url }));
      }
    }

    void generateThumbnails();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, showThumbnails]);

  // Text search across pages
  async function runSearch(query: string) {
    if (!pdfDoc || !query.trim()) {
      setMatches([]);
      setActiveMatchIndex(0);
      return;
    }
    setSearching(true);
    const q = query.trim().toLowerCase();
    const found: SearchMatch[] = [];
    try {
      for (let i = 1; i <= pdfDoc.numPages; i++) {
        const page = await pdfDoc.getPage(i);
        const content = await page.getTextContent();
        const text = content.items
          .map((it) => ('str' in it ? it.str : ''))
          .join(' ');
        const idx = text.toLowerCase().indexOf(q);
        if (idx >= 0) {
          const start = Math.max(0, idx - 25);
          const end = Math.min(text.length, idx + q.length + 35);
          found.push({ pageNumber: i, snippet: text.slice(start, end) });
        }
      }
      setMatches(found);
      setActiveMatchIndex(0);
      if (found.length > 0) {
        setCurrentPage(found[0].pageNumber);
        setPageInput(String(found[0].pageNumber));
      }
    } finally {
      setSearching(false);
    }
  }

  function stepMatch(delta: number) {
    if (matches.length === 0) return;
    const nextIdx = (activeMatchIndex + delta + matches.length) % matches.length;
    setActiveMatchIndex(nextIdx);
    const targetPage = matches[nextIdx].pageNumber;
    setCurrentPage(targetPage);
    setPageInput(String(targetPage));
  }

  function goToPage(pageNum: number) {
    if (!pdfDoc) return;
    const clamped = Math.min(Math.max(1, pageNum), numPages);
    setCurrentPage(clamped);
    setPageInput(String(clamped));
  }

  function handlePrintCanvas() {
    if (!canvasRef.current) return;
    window.print();
  }

  const toggleFullscreen = useCallback(async () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      await containerRef.current.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Keyboard shortcuts: Ctrl+F, Ctrl+P, Ctrl++, Ctrl+-, Escape
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowSearch(true);
        setTimeout(() => searchInputRef.current?.focus(), 0);
      } else if (mod && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        handlePrintCanvas();
      } else if (mod && (e.key === '+' || e.key === '=')) {
        e.preventDefault();
        setFitMode('custom');
        setScale((s) => Math.min(3, Number((s + 0.15).toFixed(2))));
      } else if (mod && e.key === '-') {
        e.preventDefault();
        setFitMode('custom');
        setScale((s) => Math.max(0.5, Number((s - 0.15).toFixed(2))));
      } else if (e.key === 'Escape') {
        if (showSearch) {
          setShowSearch(false);
        } else if (document.fullscreenElement) {
          void document.exitFullscreen();
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showSearch]);

  return (
    <div
      ref={containerRef}
      className="flex h-[calc(100vh-3.5rem)] flex-col overflow-hidden rounded-xl border border-stone-800 bg-stone-950 text-stone-100 shadow-lg"
    >
      {/* Top Toolbar (B.S Jewellers Black & Gold) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800 bg-stone-900 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleOpenFile()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 hover:bg-amber-400"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            Open PDF
          </button>

          {pdfDoc && (
            <button
              type="button"
              onClick={() => setShowThumbnails((v) => !v)}
              className="rounded-lg border border-stone-700 p-1.5 text-stone-300 hover:bg-stone-800"
              title="Toggle Thumbnails"
            >
              {showThumbnails ? (
                <PanelLeftClose className="h-4 w-4" />
              ) : (
                <PanelLeftOpen className="h-4 w-4" />
              )}
            </button>
          )}

          <span className="max-w-[200px] truncate text-xs font-medium text-amber-300">
            {fileName || 'B.S Jewellers PDF Viewer'}
          </span>
        </div>

        {/* Page Navigation */}
        {pdfDoc && (
          <div className="flex items-center gap-1.5 text-xs">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => goToPage(currentPage - 1)}
              className="rounded border border-stone-700 p-1 text-stone-300 hover:bg-stone-800 disabled:opacity-40"
              title="Previous Page"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                goToPage(Number(pageInput) || 1);
              }}
              className="flex items-center gap-1"
            >
              <input
                type="text"
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                onBlur={() => goToPage(Number(pageInput) || currentPage)}
                className="w-11 rounded border border-stone-700 bg-stone-950 px-1.5 py-1 text-center font-mono text-xs text-white"
              />
              <span className="text-stone-400">/ {numPages}</span>
            </form>
            <button
              type="button"
              disabled={currentPage >= numPages}
              onClick={() => goToPage(currentPage + 1)}
              className="rounded border border-stone-700 p-1 text-stone-300 hover:bg-stone-800 disabled:opacity-40"
              title="Next Page"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Zoom, Rotate, Search, Print, Fullscreen */}
        {pdfDoc && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setFitMode('custom');
                setScale((s) => Math.max(0.5, Number((s - 0.15).toFixed(2))));
              }}
              className="rounded border border-stone-700 p-1.5 text-stone-300 hover:bg-stone-800"
              title="Zoom Out (Ctrl+-)"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="w-12 text-center font-mono text-stone-300">
              {fitMode === 'width' ? 'Width' : fitMode === 'page' ? 'Page' : `${Math.round(scale * 100)}%`}
            </span>
            <button
              type="button"
              onClick={() => {
                setFitMode('custom');
                setScale((s) => Math.min(3, Number((s + 0.15).toFixed(2))));
              }}
              className="rounded border border-stone-700 p-1.5 text-stone-300 hover:bg-stone-800"
              title="Zoom In (Ctrl++)"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setFitMode('width')}
              className={`rounded border px-2 py-1 ${
                fitMode === 'width'
                  ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                  : 'border-stone-700 text-stone-300 hover:bg-stone-800'
              }`}
            >
              Fit Width
            </button>
            <button
              type="button"
              onClick={() => setFitMode('page')}
              className={`rounded border px-2 py-1 ${
                fitMode === 'page'
                  ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                  : 'border-stone-700 text-stone-300 hover:bg-stone-800'
              }`}
            >
              Fit Page
            </button>

            <button
              type="button"
              onClick={() => setRotation((r) => (r + 90) % 360)}
              className="rounded border border-stone-700 p-1.5 text-stone-300 hover:bg-stone-800"
              title="Rotate 90°"
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => {
                setShowSearch((v) => !v);
                setTimeout(() => searchInputRef.current?.focus(), 0);
              }}
              className="rounded border border-stone-700 p-1.5 text-stone-300 hover:bg-stone-800"
              title="Search (Ctrl+F)"
            >
              <Search className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={handlePrintCanvas}
              className="rounded border border-stone-700 p-1.5 text-stone-300 hover:bg-stone-800"
              title="Print (Ctrl+P)"
            >
              <Printer className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              className="rounded border border-stone-700 p-1.5 text-stone-300 hover:bg-stone-800"
              title="Toggle Fullscreen"
            >
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        )}
      </div>

      {/* Search Bar */}
      {showSearch && pdfDoc && (
        <div className="flex flex-wrap items-center gap-2 border-b border-stone-800 bg-stone-900/90 px-4 py-2 text-xs">
          <Search className="h-3.5 w-3.5 text-amber-400" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              void runSearch(e.target.value);
            }}
            placeholder="Search text inside PDF..."
            className="w-64 rounded border border-stone-700 bg-stone-950 px-2.5 py-1 text-white"
          />
          <span className="text-stone-400">
            {searching
              ? 'Searching...'
              : matches.length > 0
                ? `${activeMatchIndex + 1} of ${matches.length} pages matched`
                : searchQuery.trim()
                  ? 'No matches'
                  : ''}
          </span>
          {matches.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => stepMatch(-1)}
                className="rounded border border-stone-700 px-2 py-0.5 text-stone-200 hover:bg-stone-800"
              >
                Prev
              </button>
              <button
                type="button"
                onClick={() => stepMatch(1)}
                className="rounded border border-stone-700 px-2 py-0.5 text-stone-200 hover:bg-stone-800"
              >
                Next
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setShowSearch(false)}
            className="ml-auto rounded p-1 text-stone-400 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Content: Thumbnails + Document Canvas */}
      <div className="flex flex-1 overflow-hidden">
        {pdfDoc && showThumbnails && (
          <aside className="w-40 shrink-0 space-y-2.5 overflow-y-auto border-r border-stone-800 bg-stone-900/70 p-2.5">
            {Array.from({ length: numPages }, (_, idx) => idx + 1).map((pageNum) => (
              <button
                key={pageNum}
                type="button"
                onClick={() => goToPage(pageNum)}
                className={`flex w-full flex-col items-center rounded-lg border p-1.5 transition-colors ${
                  currentPage === pageNum
                    ? 'border-amber-500 bg-amber-500/10'
                    : 'border-stone-800 bg-stone-950 hover:border-stone-700'
                }`}
              >
                {thumbnails[pageNum] ? (
                  <img
                    src={thumbnails[pageNum]}
                    alt={`Page ${pageNum}`}
                    className="w-full rounded bg-white"
                  />
                ) : (
                  <div className="flex h-28 w-full items-center justify-center rounded bg-stone-900 text-[11px] text-stone-500">
                    Page {pageNum}
                  </div>
                )}
                <span className="mt-1 font-mono text-[10px] text-stone-400">{pageNum}</span>
              </button>
            ))}
          </aside>
        )}

        <div
          ref={viewportAreaRef}
          className="flex flex-1 items-start justify-center overflow-auto bg-stone-950 p-6"
        >
          {loading ? (
            <div className="my-auto text-sm text-amber-300">Loading PDF document...</div>
          ) : error ? (
            <div className="my-auto max-w-md rounded-xl border border-rose-500/40 bg-rose-950/50 p-5 text-center text-sm text-rose-200">
              {error}
            </div>
          ) : !pdfDoc ? (
            <div className="my-auto flex flex-col items-center text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/10 text-amber-400">
                <FileText className="h-8 w-8" />
              </div>
              <h2 className="mt-4 text-lg font-bold text-white">B.S Jewellers PDF Viewer</h2>
              <p className="mt-1 max-w-sm text-xs text-stone-400">
                Open any PDF file from your computer, or click &ldquo;Preview PDF&rdquo; on any saved
                bill or quotation.
              </p>
              <button
                type="button"
                onClick={() => void handleOpenFile()}
                className="mt-5 inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-400"
              >
                <FolderOpen className="h-4 w-4" />
                Open PDF File
              </button>
            </div>
          ) : (
            <div className="rounded-lg bg-white shadow-2xl ring-1 ring-stone-800">
              <canvas ref={canvasRef} className="block rounded-lg" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
