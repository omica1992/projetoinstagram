// Bibliotecas carregadas por <script> (UMD) no index.html
// React e ReactDOM: tipos globais (UMD) vindos de @types/react, liberados por allowUmdGlobalAccess
// pdf.js 3.11.174 (cdnjs) e mammoth 1.13.0 (jsdelivr) — usados só para extrair texto de documentos
declare const pdfjsLib: {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(src: { data: Uint8Array }): { promise: Promise<{ numPages: number; getPage(n: number): Promise<{ getTextContent(): Promise<{ items: { str?: string }[] }> }> }> };
};
declare const mammoth: { extractRawText(input: { arrayBuffer: ArrayBuffer }): Promise<{ value: string }> };
