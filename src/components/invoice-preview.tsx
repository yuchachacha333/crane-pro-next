'use client';

import { useEffect, useState } from 'react';
import { createSheetFile, FitPages, LayoutSheet, printSheetPages, shareSheetPages } from '@/components/print-preview';
import {
  fillInvoiceLayout,
  fillSumitomoLayout,
  type InvoiceCustomer,
  type InvoiceLine,
  type SumitomoHead,
  type SumitomoLine,
} from '@/lib/invoice-sheet';
import type { SheetLayout } from '@/lib/sheet-layout';

export default function InvoicePreview({
  customer,
  lines,
  sumitomo,
  onClose,
  onPrint,
  onShare,
}: {
  customer: InvoiceCustomer;
  lines: InvoiceLine[];
  sumitomo?: { contact: string; quoteNo: string; jobCode: string; lines: SumitomoLine[] };
  onClose: () => void;
  /** 印刷を押したときに呼ぶ（印刷済みの記録用） */
  onPrint?: () => void;
  /** 共有を押したときに呼ぶ（送付済みの記録用） */
  onShare?: () => void;
}) {
  const [layout, setLayout] = useState<SheetLayout | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [shareFile, setShareFile] = useState<File | null>(null);

  const requestKey = JSON.stringify({ customer, lines, sumitomo });

  useEffect(() => {
    let cancelled = false;
    const request = JSON.parse(requestKey) as {
      customer: InvoiceCustomer;
      lines: InvoiceLine[];
      sumitomo?: { contact: string; quoteNo: string; jobCode: string; lines: SumitomoLine[] };
    };
    const file = request.sumitomo ? '住友林業ホームエンジニアリング請求書.xlsx' : '自社請求書.xlsx';
    fetch(`/api/print/layout?file=${encodeURIComponent(file)}`)
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || '請求書のひな形を読めませんでした');
        if (cancelled) return;
        if (request.sumitomo) {
          const now = new Date();
          const head: SumitomoHead = {
            postal: request.customer.postal,
            address: request.customer.address,
            contact: request.sumitomo.contact,
            quoteNo: request.sumitomo.quoteNo,
            jobCode: request.sumitomo.jobCode,
            issueDate: `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日`,
          };
          const filled = fillSumitomoLayout(body.layout as SheetLayout, request.sumitomo.lines, head);
          filled.layout.center = true;
          setLayout(filled.layout);
          setNote(filled.omitted ? `${filled.omitted}件は欄が足りず印字していません。合計は全件です。` : filled.warning);
          return;
        }
        const filled = fillInvoiceLayout(body.layout as SheetLayout, request.lines, request.customer);
        setLayout(filled.layout);
        setNote(filled.omitted ? `${filled.omitted}件は欄が足りず印字していません。合計は全件です。` : filled.warning);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message || '請求書のひな形を読めませんでした');
      });
    return () => {
      cancelled = true;
    };
  }, [requestKey]);

  useEffect(() => {
    if (!layout) return;
    let cancelled = false;
    setShareFile(null);
    const timer = window.setTimeout(() => {
      createSheetFile('請求書').then((file) => {
        if (!cancelled) setShareFile(file);
      }).catch(() => undefined);
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [layout]);

  return (
    <div className="fixed inset-0 z-[60] overflow-auto bg-slate-300">
      <div className="no-print sticky top-0 z-10 flex items-center justify-between gap-3 bg-slate-900 px-4 py-3 text-white">
        <div className="min-w-0 flex-1 truncate text-sm font-extrabold sm:text-base">
          請求書　{customer.name}
          {sumitomo ? `　No. ${sumitomo.quoteNo}` : ''}
        </div>
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => {
              onPrint?.();
              printSheetPages(shareFile, '請求書');
            }}
            className="h-10 shrink-0 whitespace-nowrap px-3 sm:px-4 rounded-lg bg-teal-500 font-extrabold text-slate-950"
          >
            印刷
          </button>
          <button
            type="button"
            onClick={() => {
              onShare?.();
              shareSheetPages('請求書', shareFile).catch(() => undefined);
            }}
            className="h-10 shrink-0 whitespace-nowrap px-3 sm:px-4 rounded-lg bg-white font-extrabold text-slate-800"
          >
            共有
          </button>
          <button type="button" onClick={onClose} className="h-10 shrink-0 whitespace-nowrap px-3 sm:px-4 rounded-lg bg-white font-extrabold text-slate-800">
            閉じる
          </button>
        </div>
      </div>
      <div className="px-4 py-6">
        {note && <p className="mb-3 text-center text-sm font-bold text-amber-800">{note}</p>}
        {error && <p className="text-center font-bold text-rose-700">{error}</p>}
        {!layout && !error && <p className="text-center font-bold text-slate-700">請求書のひな形を読み込んでいます。</p>}
        {layout && (
          <FitPages>
            <LayoutSheet layout={layout} clip />
          </FitPages>
        )}
      </div>
    </div>
  );
}
