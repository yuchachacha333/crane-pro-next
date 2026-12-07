'use client';

import React, { useEffect, useState } from 'react';
import ContactRegisterDialog from '@/components/contact-register-dialog';
import { supabase } from '@/lib/supabase';

type Person = { id: string; code: string; name: string; tel: string; customer_code: string; customer_name: string };

export default function MasterContactFields({
  companyId,
  customerCode,
  customerName,
  name,
  tel,
  onChange,
}: {
  companyId: string;
  customerCode: string;
  customerName: string;
  name: string;
  tel: string;
  onChange: (next: { name: string; tel: string }) => void;
}) {
  const [people, setPeople] = useState<Person[]>([]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!companyId) return;
    let cancelled = false;
    supabase
      .from('customer_contacts')
      .select('id, code, name, tel, customer_code, customer_name')
      .eq('company_id', companyId)
      .then(({ data, error: loadError }) => {
        if (cancelled) return;
        if (loadError) {
          setError('担当者マスタを読めません');
          return;
        }
        const list = (data ?? [])
          .map((row) => ({
            id: String(row.id),
            code: String(row.code || ''),
            name: String(row.name || '').trim(),
            tel: String(row.tel || '').trim(),
            customer_code: String(row.customer_code || ''),
            customer_name: String(row.customer_name || ''),
          }))
          .filter((person) => person.name)
          .filter((person) => {
            if (!customerCode && !customerName) return true;
            if (customerCode && person.customer_code === customerCode) return true;
            if (customerName && person.customer_name === customerName) return true;
            return false;
          });
        setPeople(list);
        setError('');
      });
    return () => {
      cancelled = true;
    };
  }, [companyId, customerCode, customerName]);

  const known = people.find((person) => person.name === name && person.tel === tel) || people.find((person) => person.name === name);
  const value = known ? known.id : name ? '__current__' : '';

  return (
    <>
      <label className="block text-xs font-extrabold text-slate-600">
        担当者
        <select
          value={value}
          onChange={(event) => {
            const next = event.target.value;
            if (next === '__new__') {
              event.currentTarget.value = value;
              setCreating(true);
              return;
            }
            if (!next) {
              onChange({ name: '', tel: '' });
              return;
            }
            if (next === '__current__') return;
            const person = people.find((item) => item.id === next);
            if (person) onChange({ name: person.name, tel: person.tel });
          }}
          className="mt-1 h-10 w-full rounded-xl border border-slate-300 bg-white px-3 font-bold"
        >
          <option value="">担当者を選択</option>
          {!known && name ? (
            <option value="__current__">
              {name}
              {tel ? ` ${tel}` : ''}
            </option>
          ) : null}
          {people.map((person) => (
            <option key={person.id} value={person.id}>
              {person.name}
              {person.tel ? ` ${person.tel}` : ''}
            </option>
          ))}
          <option value="__new__">新規登録</option>
        </select>
      </label>
      <label className="block text-xs font-extrabold text-slate-600">
        携帯
        <p className="mt-1 flex h-10 items-center rounded-xl bg-slate-100 px-3 font-bold text-slate-800">{tel || '担当者を選ぶと入ります'}</p>
      </label>
      {error ? <p className="sm:col-span-2 text-sm font-bold text-rose-700">{error}</p> : null}
      {creating ? (
        <ContactRegisterDialog
          companyId={companyId}
          draft={{ rowId: '', customerCode, customerName }}
          onClose={() => setCreating(false)}
          onCreated={(contact) => {
            setPeople((current) => [
              ...current,
              {
                id: contact.id,
                code: contact.code,
                name: contact.name,
                tel: contact.tel,
                customer_code: contact.customer_code,
                customer_name: contact.customer_name,
              },
            ]);
            onChange({ name: contact.name, tel: contact.tel });
            setCreating(false);
          }}
        />
      ) : null}
    </>
  );
}
