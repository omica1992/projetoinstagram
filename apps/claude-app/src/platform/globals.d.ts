// Bibliotecas carregadas por <script> (UMD) no index.html
// React e ReactDOM: tipos globais (UMD) vindos de @types/react, liberados por allowUmdGlobalAccess
// pdf.js 3.11.174 (cdnjs) e mammoth 1.13.0 (jsdelivr) — usados só para extrair texto de documentos
interface PdfPage {
  getTextContent(): Promise<{ items: { str?: string }[] }>;
  getViewport(o: { scale: number }): { width: number; height: number };
  render(o: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number } }): { promise: Promise<void> };
}
declare const pdfjsLib: {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(src: { data: Uint8Array }): { promise: Promise<{ numPages: number; getPage(n: number): Promise<PdfPage> }> };
};
declare const mammoth: { extractRawText(input: { arrayBuffer: ArrayBuffer }): Promise<{ value: string }> };
