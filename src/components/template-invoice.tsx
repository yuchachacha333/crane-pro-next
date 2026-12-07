'use client';

import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createSheetFile, FitPages, LayoutSheet, printSheetPages } from '@/components/print-preview';
import type { SheetLayout } from '@/lib/sheet-layout';

function ExcelFrame({
  url,
  layouts,
  frameRef,
}: {
  url: string;
  layouts: SheetLayout[];
  frameRef: RefObject<HTMLIFrameElement | null>;
}) {
  const landscape = layouts[0]?.orientation === 'landscape';
  const pages = Math.max(1, layouts.length);
  const pageW = landscape ? 297 : 210;
  const pageH = (landscape ? 210 : 297) * pages;
  return (
    <div
      className="mx-auto w-full"
      style={{ aspectRatio: `${pageW} / ${pageH}`, minHeight: 'calc(100vh - 5.25rem)' }}
    >
      <iframe ref={frameRef} title="請求書" src={`${url}#zoom=page-width`} className="block h-full w-full rounded-xl bg-white" />
    </div>
  );
}

function saveFile(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * 指定用紙の請求書を表示・印刷・PDF化する。
 * この端末にExcel受付があれば、Excelで作ったPDFをそのまま使う。
 * 無ければ、ブラウザの中だけで簡易に作る。
 */
export default function TemplateInvoice({
  layouts,
  title,
  excelPdf,
  excelNote,
  gmail,
  onClose,
  onPrint,
  onMail,
  onNext,
}: {
  layouts: SheetLayout[];
  title: string;
  /** Excelで作ったPDF。あれば、それを表示・印刷する */
  excelPdf?: File | null;
  /** Excel受付はあるが、そのパソコンで Excel を開けなかったときの説明 */
  excelNote?: string;
  /** 指定があるときは、PDFを保存してからGmailを開く */
  gmail?: { href: string; popup: Window | null; to?: string };
  onClose: () => void;
  /** 印刷を押したときに呼ぶ（印刷済みの記録用） */
  onPrint?: () => void;
  /** Gmailを開いたときに呼ぶ（送付済みの記録用） */
  onMail?: () => void;
  /** 複数現場を続けて出すとき、印刷のあとに次へ進む */
  onNext?: () => void;
}) {
  const [made, setMade] = useState<File | null>(null);
  const [printed, setPrinted] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const excelUrl = useMemo(() => (excelPdf ? URL.createObjectURL(excelPdf) : ''), [excelPdf]);
  const file = excelPdf || made;

  useEffect(() => () => {
    if (excelUrl) URL.revokeObjectURL(excelUrl);
  }, [excelUrl]);

  useEffect(() => {
    let cancelled = false;
    const finish = (pdf: File) => {
      if (gmail) {
        saveFile(pdf);
        if (gmail.popup && !gmail.popup.closed) gmail.popup.location.href = gmail.href;
        onMail?.();
        const to = gmail.to?.trim();
        setMessage(
          to
            ? `PDFを保存しました。宛先は担当者の ${to} です。Gmailで、保存した「${pdf.name}」を添付してから送信してください。`
            : `PDFを保存しました。この担当者のメールアドレスは未登録です。Gmailの宛先を入れて、保存した「${pdf.name}」を添付してから送信してください。`
        );
      }
    };
    if (excelPdf) {
      finish(excelPdf);
      return;
    }
    const timer = window.setTimeout(() => {
      createSheetFile(title)
        .then((pdf) => {
          if (cancelled) return;
          if (!pdf) {
            setError('請求書のPDFを作れませんでした');
            gmail?.popup?.close();
            return;
          }
          setMade(pdf);
          finish(pdf);
        })
        .catch(() => {
          if (cancelled) return;
          setError('請求書のPDFを作れませんでした');
          gmail?.popup?.close();
        });
    }, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // 表示するたびに1回だけ作る
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layouts, excelPdf]);

  useEffect(() => {
    setPrinted(false);
  }, [title]);

  function print() {
    setPrinted(true);
    onPrint?.();
    if (excelUrl) {
      const win = frameRef.current?.contentWindow;
      if (!win) {
        setError('印刷画面を開けませんでした。PDFを保存してから印刷してください。');
        return;
      }
      // 別窓で開くと、PDFが載る前の白紙とアドレスが印刷される
      try {
        win.focus();
        win.print();
      } catch {
        setError('印刷画面を開けませんでした。PDFを保存してから印刷してください。');
      }
      return;
    }
    printSheetPages(made, title);
  }

  return (
    <div className="fixed inset-0 z-[200] overflow-auto bg-slate-300">
      <div className="no-print sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 bg-slate-900 px-4 py-3 text-white">
        <div className="font-extrabold">{title}</div>
        <div className="flex flex-wrap items-center gap-2">
          {gmail && (
            <a
              href={gmail.href}
              target="_blank"
              rel="noopener noreferrer"
              className="h-10 px-4 inline-flex items-center rounded-lg bg-teal-500 font-extrabold text-slate-950"
            >
              {gmail.to?.trim() ? `Gmail（${gmail.to.trim()}）` : 'Gmailを開く'}
            </a>
          )}
          <button type="button" onClick={print} className="h-10 px-4 rounded-lg bg-white font-extrabold text-slate-800">
            印刷
          </button>
          {onNext && printed ? (
            <button type="button" onClick={onNext} className="h-10 px-4 rounded-lg bg-amber-400 font-extrabold text-slate-950">
              次の現場へ
            </button>
          ) : null}
          <button
            type="button"
            disabled={!file}
            onClick={() => file && saveFile(file)}
            className="h-10 px-4 rounded-lg bg-white font-extrabold text-slate-800 disabled:opacity-60"
          >
            PDFを保存
          </button>
          <button type="button" onClick={onClose} className="h-10 px-4 rounded-lg bg-white font-extrabold text-slate-800">
            閉じる
          </button>
        </div>
      </div>
      <div className="px-2 pb-3 pt-2">
        {onNext && !printed ? (
          <p className="mb-2 text-center text-sm font-bold text-slate-900">印刷を押すと、この請求書を確定して次の現場へ進めます。</p>
        ) : null}
        {message && <p className="mb-2 text-center text-sm font-bold text-teal-900">{message}</p>}
        {error && <p className="mb-2 text-center text-sm font-bold text-rose-700">{error}</p>}
        {!excelPdf && (
          <p className="mb-3 rounded-xl border-2 border-slate-800 bg-white px-4 py-3 text-center text-sm font-bold leading-relaxed text-slate-900">
            {excelNote ? (
              <>
                {excelNote} もう一度、請求書ボタンを押してください。
              </>
            ) : (
              <>
                このパソコンにはExcel受付が入っていないため、簡易表示です。Excelの用紙どおりにするには、
                <a href="/api/invoices/helper" className="mx-1 whitespace-nowrap font-black underline">
                  Excel受付を入れる
                </a>
                を一度だけ行ってください。
              </>
            )}
          </p>
        )}
        {excelPdf ? (
          <ExcelFrame url={excelUrl} layouts={layouts} frameRef={frameRef} />
        ) : (
          layouts.map((layout, index) => (
            <FitPages key={index} fill>
              <LayoutSheet layout={layout} />
            </FitPages>
          ))
        )}
      </div>
    </div>
  );
}
