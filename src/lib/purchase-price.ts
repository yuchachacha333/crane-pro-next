import { sameCode, sameParty } from '@/lib/party-name';
import { finitePrice } from '@/lib/sales-price';
import { supabase } from '@/lib/supabase';

export type PurchaseHistoryRow = {
  id?: string;
  purchase_amount?: number | null;
  supplier_code?: string | null;
  supplier_name?: string | null;
  requested_model?: string | null;
  is_cancelled?: boolean | null;
};

/** 庸車先（名前またはコード）と機種が一致する、いちばん新しい仕入金額 */
export function findPurchaseAmount(
  rows: PurchaseHistoryRow[],
  supplierCode: string,
  supplierName: string,
  model: string,
  excludeId?: string
): number | null {
  const machine = model.trim();
  const name = supplierName.trim();
  const code = supplierCode.trim();
  if (!machine || (!name && !code)) return null;
  const hit = rows.find((item) => {
    if (excludeId && item.id === excludeId) return false;
    if (item.is_cancelled) return false;
    if (!sameParty(String(item.requested_model || ''), machine)) return false;
    const byName = Boolean(name) && sameParty(String(item.supplier_name || ''), name);
    const byCode = Boolean(code) && sameCode(String(item.supplier_code || ''), code);
    return (byName || byCode) && finitePrice(item.purchase_amount) != null;
  });
  return hit ? finitePrice(hit.purchase_amount) : null;
}

export async function purchaseHistory(companyId: string): Promise<PurchaseHistoryRow[]> {
  if (!companyId) return [];
  const { data, error } = await supabase
    .from('dispatches')
    .select('id, purchase_amount, supplier_code, supplier_name, requested_model, is_cancelled')
    .eq('company_id', companyId)
    .not('purchase_amount', 'is', null)
    .order('work_date', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(1000);
  if (error || !data) return [];
  return data as PurchaseHistoryRow[];
}

export async function latestPurchaseAmount(
  companyId: string,
  supplierCode: string,
  supplierName: string,
  model: string,
  excludeId?: string
): Promise<number | null> {
  const rows = await purchaseHistory(companyId);
  return findPurchaseAmount(rows, supplierCode, supplierName, model, excludeId);
}
