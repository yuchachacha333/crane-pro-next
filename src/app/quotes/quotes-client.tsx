'use client';

import { useEffect, useRef, useState } from 'react';
import AppSidebar from '@/components/app-sidebar';
import NamePicker, { type NameItem } from '@/components/name-picker';
import { FitPages, LayoutSheet, createSheetFile, printSheetPages, shareSheetPages } from '@/components/print-preview';
import { lookupPostal } from '@/lib/address-lookup';
import { fillQuoteLayout } from '@/lib/invoice-sheet';
import { nextMasterCode } from '@/lib/next-code';
import { nextQuoteNo, partyLabel, personLabel } from '@/lib/quote-text';
import type { SheetLayout } from '@/lib/sheet-layout';
import { getDefaultCompanyId, supabase } from '@/lib/supabase';

type Customer = {
  code: string;
  name: string;
  kana?: string;
  search_word?: string;
  postal_code?: string | null;
  address1?: string | null;
  address2?: string | null;
};

type Contact = {
  code: string;
  customer_code: string;
  customer_name: string;
  name: string;
  tel?: string | null;
};

type Model = {
  code?: string;
  name: string;
  kana?: string;
  search_word?: string;
  unit_name?: string | null;
  standard_price_a?: number | null;
};

type Extra = {
  code?: string;
  name: string;
  kana?: string;
  search_word?: string;
  unit_name?: string | null;
};

export type QuoteLineRecord = {
  kind: 'model' | 'extra';
  name: string;
  quantity: string;
  unit: string;
  unit_price: number | null;
};

type LineDraft = {
  key: string;
  kind: 'model' | 'extra';
  name: string;
  quantity: string;
  unit: string;
  unitPrice: string;
};

export type QuoteRecord = {
  id: string;
  quote_no: string;
  customer_code: string;
  customer_name: string;
  contact_name: string;
  postal: string;
  address: string;
  subject: string;
  model_name: string;
  quantity: string;
  unit_name: string;
  unit_price: number | null;
  note: string;
  lines?: QuoteLineRecord[] | null;
  created_at: string;
};

function emptyLine(key: string): LineDraft {
  return { key, kind: 'model', name: '', quantity: '1', unit: '', unitPrice: '' };
}

function storedLines(record: QuoteRecord): QuoteLineRecord[] {
  if (Array.isArray(record.lines) && record.lines.some((line) => String(line?.name || '').trim())) {
    return record.lines.filter((line) => String(line?.name || '').trim());
  }
  if (!String(record.model_name || '').trim()) return [];
  return [
    {
      kind: 'model',
      name: record.model_name,
      quantity: record.quantity,
      unit: record.unit_name || '',
      unit_price: record.unit_price,
    },
  ];
}

function postalOf(value: string | null | undefined) {
  const text = String(value || '').trim();
  if (!text) return '';
  return text.startsWith('〒') ? text : `〒${text}`;
}

function lineAmount(quantity: string, price: number | null) {
  if (price == null || !Number.isFinite(price)) return null;
  const qty = Number(String(quantity).replace(/,/g, '').trim());
  if (String(quantity).trim() && Number.isFinite(qty)) return Math.round(qty * price);
  return Math.round(price);
}

function when(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function money(value: number | null) {
  if (value == null || !Number.isFinite(value)) return '';
  return `¥${Math.round(value).toLocaleString('ja-JP')}`;
}

function quoteNet(record: QuoteRecord) {
  let sum = 0;
  let any = false;
  for (const line of storedLines(record)) {
    const amount = lineAmount(line.quantity, line.unit_price);
    if (amount == null) continue;
    sum += amount;
    any = true;
  }
  return any ? sum : null;
}

function quoteGross(record: QuoteRecord) {
  const net = quoteNet(record);
  return net == null ? null : Math.round(net * 1.1);
}

function draftGross(lines: LineDraft[]) {
  return quoteGross({
    id: '',
    quote_no: '',
    customer_code: '',
    customer_name: '',
    contact_name: '',
    postal: '',
    address: '',
    subject: '',
    model_name: '',
    quantity: '',
    unit_name: '',
    unit_price: null,
    note: '',
    created_at: '',
    lines: lines
      .filter((line) => line.name.trim())
      .map((line) => ({
        kind: line.kind,
        name: line.name,
        quantity: line.quantity,
        unit: line.unit,
        unit_price: line.unitPrice.trim() === '' ? null : Number(line.unitPrice.replace(/,/g, '')),
      })),
  });
}

export default function QuotesClient() {
  const [companyId, setCompanyId] = useState('');
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [extras, setExtras] = useState<Extra[]>([]);
  const [records, setRecords] = useState<QuoteRecord[]>([]);
  const [error, setError] = useState('');
  const [tableMissing, setTableMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<QuoteRecord | null>(null);
  const [customerOpen, setCustomerOpen] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  const [newCustomer, setNewCustomer] = useState({ name: '', postal: '', address: '', tel: '' });
  const [newContact, setNewContact] = useState({ name: '', tel: '' });

  const [customerCode, setCustomerCode] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [contactName, setContactName] = useState('');
  const [subject, setSubject] = useState('');
  const [lines, setLines] = useState<LineDraft[]>(() => [emptyLine('1'), emptyLine('2')]);
  const [note, setNote] = useState('');
  const lineSeq = useRef(3);

  useEffect(() => {
    getDefaultCompanyId()
      .then(setCompanyId)
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(() => {
    if (!companyId) return;
    let cancelled = false;
    Promise.all([
      supabase.from('customers').select('code, name, kana, search_word, postal_code, address1, address2').eq('company_id', companyId).order('code'),
      supabase.from('customer_contacts').select('code, customer_code, customer_name, name, tel').eq('company_id', companyId),
      supabase.from('machine_models').select('*').eq('company_id', companyId),
      supabase.from('products').select('code, name, kana, unit_name, category1').eq('company_id', companyId),
      supabase.from('quotes').select('*').eq('company_id', companyId).order('created_at', { ascending: false }),
    ]).then(([customerRes, contactRes, modelRes, extraRes, quoteRes]) => {
      if (cancelled) return;
      if (!customerRes.error) setCustomers((customerRes.data ?? []) as Customer[]);
      if (!contactRes.error) setContacts((contactRes.data ?? []) as Contact[]);
      if (modelRes.error) setError(modelRes.error.message);
      else setModels((modelRes.data ?? []) as Model[]);
      if (!extraRes.error) {
        setExtras(
          ((extraRes.data ?? []) as (Extra & { category1?: string })[]).filter((item) => item.category1 === '付帯' && item.name)
        );
      }
      if (quoteRes.error) {
        const message = quoteRes.error.message || '';
        if (/quotes|schema cache|relation/i.test(message)) setTableMissing(true);
        else setError(message);
        return;
      }
      setTableMissing(false);
      setRecords((quoteRes.data ?? []) as QuoteRecord[]);
    });
    return () => {
      cancelled = true;
    };
  }, [companyId]);

  const customerItems: NameItem[] = customers
    .filter((customer) => customer.name)
    .map((customer) => ({
      id: String(customer.code || customer.name),
      name: customer.name,
      kana: customer.kana || '',
      searchWord: customer.search_word || '',
      detail: [customer.address1, customer.address2].filter(Boolean).join(' '),
    }));
  const modelItems: NameItem[] = models
    .filter((model) => model.name)
    .map((model) => ({
      id: String(model.code || model.name),
      name: model.name,
      kana: model.kana || '',
      searchWord: model.search_word || model.code || '',
      detail: model.standard_price_a != null ? `標準単価 ${Number(model.standard_price_a).toLocaleString('ja-JP')}` : '',
    }));
  const extraItems: NameItem[] = extras
    .filter((item) => item.name)
    .map((item) => ({
      id: String(item.code || item.name),
      name: item.name,
      kana: item.kana || '',
      searchWord: item.search_word || item.code || '',
      detail: item.unit_name || '',
    }));
  const partyContacts = contacts.filter(
    (contact) =>
      contact.name &&
      ((customerCode && contact.customer_code === customerCode) || (customerName && contact.customer_name === customerName))
  );
  const customer = customers.find((item) => (customerCode && item.code === customerCode) || item.name === customerName);
  const addressed = partyLabel(customerName, Boolean(contactName.trim()));
  const signedContact = personLabel(contactName);

  function chooseCustomer(name: string, id?: string) {
    const hit = customers.find((item) => (id && item.code === id) || item.name === name);
    const code = hit?.code || '';
    setCustomerCode(code);
    setCustomerName(hit?.name || name);
    const people = contacts.filter(
      (contact) => contact.name && ((code && contact.customer_code === code) || contact.customer_name === (hit?.name || name))
    );
    setContactName(people.length === 1 ? people[0].name : '');
  }

  function patchLine(key: string, patch: Partial<LineDraft>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  function chooseLine(key: string, name: string, id?: string) {
    const line = lines.find((item) => item.key === key);
    if (!line) return;
    if (line.kind === 'extra') {
      const hit = extras.find((item) => (id && item.code === id) || (name && item.name === name));
      if (!hit) return;
      patchLine(key, { name: hit.name, unit: String(hit.unit_name || '').trim() });
      return;
    }
    const hit = models.find((item) => (id && item.code === id) || item.name === name);
    const price = hit?.standard_price_a;
    patchLine(key, {
      name: hit?.name || name,
      unit: String(hit?.unit_name || '').trim(),
      unitPrice: price == null || !Number.isFinite(Number(price)) ? '' : String(Number(price)),
    });
  }

  function addLine() {
    const key = String(lineSeq.current);
    lineSeq.current += 1;
    setLines((current) => [...current, emptyLine(key)]);
  }

  async function fillAddressFromPostal() {
    const zip = newCustomer.postal.trim();
    if (!zip) return;
    const found = await lookupPostal({ zip });
    if (!found.address) return;
    setNewCustomer((current) => ({ ...current, postal: found.zip || current.postal, address: current.address || found.address }));
  }

  async function registerCustomer() {
    const name = newCustomer.name.trim();
    if (!companyId || !name) {
      setError('得意先名を入力してください。');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const code = await nextMasterCode('customers', companyId);
      const postal = newCustomer.postal.trim();
      const address = newCustomer.address.trim();
      const tel = newCustomer.tel.trim();
      const { error: insertError } = await supabase.from('customers').insert({
        company_id: companyId,
        code,
        name,
        postal_code: postal || null,
        address1: address || null,
        tel: tel || null,
      });
      if (insertError) throw insertError;
      const created: Customer = { code, name, postal_code: postal, address1: address };
      setCustomers((current) => [...current, created].sort((a, b) => a.code.localeCompare(b.code)));
      setCustomerCode(code);
      setCustomerName(name);
      setContactName('');
      setNewCustomer({ name: '', postal: '', address: '', tel: '' });
      setCustomerOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '得意先を登録できませんでした。');
    } finally {
      setSaving(false);
    }
  }

  async function registerContact() {
    const name = newContact.name.trim();
    if (!companyId || !customerName.trim()) {
      setError('先に提出先を選んでください。');
      return;
    }
    if (!name) {
      setError('担当者名を入力してください。');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const code = await nextMasterCode('customer_contacts', companyId);
      const tel = newContact.tel.trim();
      const { error: insertError } = await supabase.from('customer_contacts').insert({
        company_id: companyId,
        code,
        customer_code: customerCode,
        customer_name: customerName.trim(),
        name,
        tel: tel || null,
      });
      if (insertError) throw insertError;
      setContacts((current) => [
        ...current,
        { code, customer_code: customerCode, customer_name: customerName.trim(), name, tel },
      ]);
      setContactName(name);
      setNewContact({ name: '', tel: '' });
      setContactOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '担当者を登録できませんでした。');
    } finally {
      setSaving(false);
    }
  }

  async function createQuote() {
    const filled = lines
      .map((line) => ({
        kind: line.kind,
        name: line.name.trim(),
        quantity: line.quantity.trim() || '1',
        unit: line.unit.trim(),
        unit_price: line.unitPrice.trim() === '' ? null : Number(line.unitPrice.replace(/,/g, '')),
      }))
      .filter((line) => line.name);
    if (!customerName.trim()) {
      setError('提出先を選んでください。');
      return;
    }
    if (!filled.length) {
      setError('機種または付帯売上を1行以上入れてください。');
      return;
    }
    if (filled.some((line) => line.kind === 'extra' && !extras.some((item) => item.name === line.name))) {
      setError('付帯売上はマスタから選んでください。');
      return;
    }
    if (filled.some((line) => line.unit_price != null && !Number.isFinite(line.unit_price))) {
      setError('単価は数字で入力してください。');
      return;
    }
    setSaving(true);
    setError('');
    const first = filled[0];
    const record: QuoteRecord = {
      id: '',
      quote_no: nextQuoteNo(records, new Date()),
      customer_code: customerCode,
      customer_name: customerName.trim(),
      contact_name: contactName.trim(),
      postal: postalOf(customer?.postal_code),
      address: [customer?.address1, customer?.address2].filter(Boolean).join(' '),
      subject: subject.trim(),
      model_name: first.name,
      quantity: first.quantity,
      unit_name: first.unit,
      unit_price: first.unit_price,
      note: note.trim(),
      lines: filled,
      created_at: new Date().toISOString(),
    };
    const { data, error: insertError } = await supabase
      .from('quotes')
      .insert({
        company_id: companyId,
        quote_no: record.quote_no,
        customer_code: record.customer_code,
        customer_name: record.customer_name,
        contact_name: record.contact_name,
        postal: record.postal,
        address: record.address,
        subject: record.subject,
        model_name: record.model_name,
        quantity: record.quantity,
        unit_name: record.unit_name,
        unit_price: record.unit_price,
        note: record.note,
        lines: filled,
      })
      .select('*')
      .single();
    setSaving(false);
    if (insertError) {
      const message = insertError.message || '';
      if (/quotes|schema cache|relation/i.test(message)) {
        setTableMissing(true);
        setError('見積の記録テーブルがまだありません。下の見積書は表示できますが、一覧には残りません。');
        setPreview(record);
        return;
      }
      setError(message);
      return;
    }
    const saved = data as QuoteRecord;
    setRecords((prev) => [saved, ...prev.filter((item) => item.id !== saved.id)]);
    setPreview(saved);
    setSubject('');
    setNote('');
    setLines([emptyLine('1'), emptyLine('2')]);
    lineSeq.current = 3;
  }

  async function deleteQuote(record: QuoteRecord) {
    if (!record.id) return;
    if (!window.confirm(`見積 ${record.quote_no} を削除しますか？`)) return;
    const { error: deleteError } = await supabase.from('quotes').delete().eq('id', record.id);
    if (deleteError) {
      setError(deleteError.message);
      return;
    }
    setRecords((current) => current.filter((item) => item.id !== record.id));
    setPreview((current) => (current?.id === record.id ? null : current));
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 md:flex">
      <AppSidebar active="quotes" />
      <main className="flex-1 min-w-0 p-4 md:p-6">
        <h1 className="text-2xl font-black">見積を作成</h1>
        <p className="mt-1 text-sm font-bold text-slate-600">提出先と明細を入れて、見積書にします。</p>
        {tableMissing && (
          <p className="mt-3 rounded-xl bg-amber-50 px-4 py-3 text-sm font-bold text-amber-950">
            記録を残すには、Supabase の SQL Editor で supabase/quotes.sql を1回実行してください。
          </p>
        )}
        {error && <p className="mt-3 font-bold text-rose-700">{error}</p>}

        <section className="mt-3 rounded-2xl bg-white p-3 shadow-sm">
          <div className="grid items-start gap-3 lg:grid-cols-2">
            <div className="grid content-start gap-2">
            <div>
              <div className="flex items-end justify-between gap-2">
                <label className="block min-w-0 flex-1 text-sm font-black">
                  提出先
                  <NamePicker
                    value={customerName}
                    items={customerItems}
                    placeholder="得意先を選ぶ"
                    title="提出先"
                    browse
                    className="mt-1 h-11 w-full rounded-lg border border-slate-300 px-2 text-sm font-bold lg:h-9"
                    onSelect={chooseCustomer}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setCustomerOpen((open) => !open)}
                  className="mb-px h-9 shrink-0 rounded-lg border border-teal-700 px-2 text-xs font-black text-teal-800 lg:h-9"
                >
                  新規
                </button>
              </div>
              {addressed && <p className="mt-0.5 text-[11px] font-bold leading-4 text-teal-800">宛名「{addressed}」</p>}
              {customerOpen && (
                <div className="mt-2 grid gap-2 rounded-xl bg-slate-50 p-3">
                  <input
                    value={newCustomer.name}
                    onChange={(event) => setNewCustomer((current) => ({ ...current, name: event.target.value }))}
                    placeholder="得意先名"
                    className="h-10 rounded-lg border border-slate-300 px-3 font-bold"
                  />
                  <div className="grid grid-cols-[8rem_1fr] gap-2">
                    <input
                      value={newCustomer.postal}
                      onChange={(event) => setNewCustomer((current) => ({ ...current, postal: event.target.value }))}
                      onBlur={() => fillAddressFromPostal().catch(() => undefined)}
                      placeholder="郵便番号"
                      className="h-10 rounded-lg border border-slate-300 px-3 font-bold"
                    />
                    <input
                      value={newCustomer.address}
                      onChange={(event) => setNewCustomer((current) => ({ ...current, address: event.target.value }))}
                      placeholder="住所"
                      className="h-10 rounded-lg border border-slate-300 px-3 font-bold"
                    />
                  </div>
                  <input
                    value={newCustomer.tel}
                    onChange={(event) => setNewCustomer((current) => ({ ...current, tel: event.target.value }))}
                    placeholder="電話番号"
                    className="h-10 rounded-lg border border-slate-300 px-3 font-bold"
                  />
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => registerCustomer()}
                    className="h-10 rounded-lg bg-slate-900 font-black text-white disabled:opacity-50"
                  >
                    得意先を登録する
                  </button>
                </div>
              )}
            </div>
            <div>
              <div className="flex items-end justify-between gap-2">
                <label className="block min-w-0 flex-1 text-sm font-black">
                  担当者
                  <select
                    value={contactName}
                    onChange={(event) => setContactName(event.target.value)}
                    className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm font-bold lg:h-9"
                  >
                    <option value="">担当者なし</option>
                    {partyContacts.map((contact) => (
                      <option key={contact.code || contact.name} value={contact.name}>
                        {personLabel(contact.name)}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() => setContactOpen((open) => !open)}
                  className="mb-px h-9 shrink-0 rounded-lg border border-teal-700 px-2 text-xs font-black text-teal-800"
                >
                  新規
                </button>
              </div>
              {signedContact && <p className="mt-0.5 text-[11px] font-bold leading-4 text-teal-800">担当「{signedContact}」</p>}
              {contactOpen && (
                <div className="mt-2 grid gap-2 rounded-xl bg-slate-50 p-3">
                  <input
                    value={newContact.name}
                    onChange={(event) => setNewContact((current) => ({ ...current, name: event.target.value }))}
                    placeholder="担当者名"
                    className="h-10 rounded-lg border border-slate-300 px-3 font-bold"
                  />
                  <input
                    value={newContact.tel}
                    onChange={(event) => setNewContact((current) => ({ ...current, tel: event.target.value }))}
                    placeholder="携帯番号"
                    className="h-10 rounded-lg border border-slate-300 px-3 font-bold"
                  />
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => registerContact()}
                    className="h-10 rounded-lg bg-slate-900 font-black text-white disabled:opacity-50"
                  >
                    担当者を登録する
                  </button>
                </div>
              )}
            </div>
            <label className="block text-sm font-black">
              件名
              <input
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                placeholder="自由に記入"
                className="mt-1 h-11 w-full rounded-lg border border-slate-300 px-2 text-sm font-bold lg:h-9"
              />
            </label>
            <label className="block text-sm font-black">
              備考
              <textarea
                value={note}
                onChange={(event) => setNote(event.target.value)}
                rows={3}
                placeholder="見積書のいちばん下の備考欄に入ります"
                className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm font-bold"
              />
            </label>
            </div>
            <div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="font-black">明細</h2>
              <p className="text-sm font-black text-slate-700">税込 {money(draftGross(lines)) || '¥0'}</p>
            </div>
            <div className="mt-2 space-y-2">
              {lines.map((line, index) => {
                const price = line.unitPrice.trim() === '' ? null : Number(line.unitPrice.replace(/,/g, ''));
                const amount = lineAmount(line.quantity, price);
                return (
                  <div key={line.key} className="rounded-lg bg-white p-2 shadow-sm">
                    <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1">
                      <div className="flex rounded-md bg-slate-100 p-0.5 text-xs font-black">
                        <button
                          type="button"
                          onClick={() => patchLine(line.key, { kind: 'model', name: '', unit: '', unitPrice: '' })}
                          className={line.kind === 'model' ? 'rounded bg-white px-2 py-1 shadow-sm' : 'px-2 py-1 text-slate-500'}
                        >
                          機種
                        </button>
                        <button
                          type="button"
                          onClick={() => patchLine(line.key, { kind: 'extra', name: '', unit: '', unitPrice: '' })}
                          className={line.kind === 'extra' ? 'rounded bg-white px-2 py-1 shadow-sm' : 'px-2 py-1 text-slate-500'}
                        >
                          付帯
                        </button>
                      </div>
                      <NamePicker
                        value={line.name}
                        items={line.kind === 'extra' ? extraItems : modelItems}
                        placeholder={line.kind === 'extra' ? '付帯売上を選ぶ' : '機種を選ぶ'}
                        title={line.kind === 'extra' ? '付帯売上' : '機種'}
                        browse
                        className="h-11 w-full rounded-lg border border-slate-300 px-2 text-sm font-bold lg:h-9"
                        onSelect={(name, id) => chooseLine(line.key, name, id)}
                      />
                      {lines.length > 1 ? (
                        <button
                          type="button"
                          onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}
                          className="px-1 text-xs font-black text-rose-700"
                          aria-label={`${index + 1}行目を消す`}
                        >
                          消す
                        </button>
                      ) : (
                        <span className="text-[11px] font-bold text-slate-400">{index + 1}</span>
                      )}
                    </div>
                    <div className="mt-1 grid grid-cols-4 gap-1">
                      <input
                        value={line.quantity}
                        onChange={(event) => patchLine(line.key, { quantity: event.target.value })}
                        placeholder="数量"
                        aria-label="数量"
                        className="h-11 rounded-lg border border-slate-300 px-2 text-sm font-bold lg:h-9"
                      />
                      <input
                        value={line.unit}
                        onChange={(event) => patchLine(line.key, { unit: event.target.value })}
                        placeholder="単位"
                        aria-label="単位"
                        className="h-11 rounded-lg border border-slate-300 px-2 text-sm font-bold lg:h-9"
                      />
                      <input
                        value={line.unitPrice}
                        onChange={(event) => patchLine(line.key, { unitPrice: event.target.value })}
                        inputMode="numeric"
                        placeholder="単価"
                        aria-label="単価"
                        className="h-11 rounded-lg border border-slate-300 px-2 text-sm font-bold lg:h-9"
                      />
                      <div className="flex h-11 items-center justify-end rounded-lg bg-slate-100 px-2 text-sm font-black lg:h-9">
                        {money(amount) || '金額'}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              onClick={addLine}
              className="mt-2 h-9 w-full rounded-lg border border-dashed border-slate-400 text-sm font-black text-slate-700"
            >
              行を追加
            </button>
          </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => createQuote().catch((err: Error) => setError(err.message))}
            disabled={saving}
            className="mt-4 h-11 rounded-xl bg-teal-700 px-5 font-black text-white disabled:opacity-50"
          >
            {saving ? '作成中...' : 'この内容で見積書を作る'}
          </button>
        </section>

        <section className="mt-6">
          <h2 className="font-black">見積の記録</h2>
          {records.length === 0 ? (
            <p className="mt-2 text-sm font-bold text-slate-500">まだ見積はありません。</p>
          ) : (
            <div className="mt-2 overflow-x-auto rounded-2xl bg-white shadow-sm">
              <table className="w-full min-w-[720px] text-sm">
                <thead className="bg-slate-900 text-left text-white">
                  <tr>
                    <th className="px-3 py-2">見積No</th>
                    <th className="px-3 py-2">作成</th>
                    <th className="px-3 py-2">提出先</th>
                    <th className="px-3 py-2">件名</th>
                    <th className="px-3 py-2">明細</th>
                    <th className="px-3 py-2">税込</th>
                    <th className="px-3 py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((record) => (
                    <tr key={record.id} className="border-t border-slate-200">
                      <td className="px-3 py-2 font-black">{record.quote_no}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{when(record.created_at)}</td>
                      <td className="px-3 py-2 font-bold">{record.customer_name}</td>
                      <td className="px-3 py-2">{record.subject}</td>
                      <td className="px-3 py-2">{storedLines(record).map((line) => line.name).join('、')}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{money(quoteGross(record))}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setPreview(record)}
                          className="rounded-lg bg-teal-50 px-3 py-1.5 font-black text-teal-900"
                        >
                          表示
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteQuote(record)}
                          className="ml-2 rounded-lg px-3 py-1.5 font-black text-rose-700"
                        >
                          削除
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
      {preview && <QuotePreview record={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}

function QuotePreview({ record, onClose }: { record: QuoteRecord; onClose: () => void }) {
  const [layout, setLayout] = useState<SheetLayout | null>(null);
  const [error, setError] = useState('');
  const [shareFile, setShareFile] = useState<File | null>(null);

  useEffect(() => {
    const sheetLines = storedLines(record);
    let cancelled = false;
    fetch(`/api/print/layout?file=${encodeURIComponent('自社見積書.xlsx')}`)
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || '見積書のひな形を読めませんでした');
        if (cancelled) return;
        const filled = fillQuoteLayout(
          body.layout as SheetLayout,
          sheetLines.map((line) => ({
            machine: line.name,
            date: '',
            site: '',
            qty: line.quantity,
            unit: line.unit,
            price: line.unit_price ?? '',
            amount: lineAmount(line.quantity, line.unit_price) ?? '',
            note: '',
          })),
          {
            name: partyLabel(record.customer_name, Boolean(String(record.contact_name || '').trim())),
            postal: record.postal,
            address: record.address,
            contact: personLabel(record.contact_name),
            subject: record.subject,
            quoteNo: record.quote_no,
            remark: record.note,
          }
        );
        setLayout(filled.layout);
        setError(filled.warning);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message || '見積書のひな形を読めませんでした');
      });
    return () => {
      cancelled = true;
    };
  }, [record]);

  useEffect(() => {
    if (!layout) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      createSheetFile(`見積書 ${record.quote_no}`).then((file) => {
        if (!cancelled) setShareFile(file);
      }).catch(() => undefined);
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [layout, record.quote_no]);

  return (
    <div className="fixed inset-0 z-[60] overflow-auto bg-slate-300">
      <div className="no-print sticky top-0 z-10 flex items-center justify-between gap-3 bg-slate-900 px-4 py-3 text-white">
        <div className="font-extrabold">見積書　No. {record.quote_no}</div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => printSheetPages(shareFile, `見積書 ${record.quote_no}`)} className="h-10 rounded-lg bg-teal-500 px-4 font-extrabold text-slate-950">
            印刷
          </button>
          <button type="button" onClick={() => shareSheetPages(`見積書 ${record.quote_no}`, shareFile).catch(() => undefined)} className="h-10 rounded-lg bg-white px-4 font-extrabold text-slate-800">
            共有
          </button>
          <button type="button" onClick={onClose} className="h-10 rounded-lg bg-white px-4 font-extrabold text-slate-800">
            閉じる
          </button>
        </div>
      </div>
      <div className="px-4 py-6">
        {error && <p className="mb-3 text-center font-bold text-rose-700">{error}</p>}
        {!layout && !error && <p className="text-center font-bold text-slate-700">見積書のひな形を読み込んでいます。</p>}
        {layout && (
          <FitPages>
            <LayoutSheet layout={layout} clip />
          </FitPages>
        )}
      </div>
    </div>
  );
}
