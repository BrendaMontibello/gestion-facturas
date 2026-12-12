import { createClient as supabase } from "../db/client/supabase-client";
import { rangoMesFacturacionDesdeFecha } from "../date";

const UUID_NEVER = "00000000-0000-0000-0000-000000000000";
const CHUNK = 80;

export type BorradoMes = {
  extras: number;
  lineas: number;
  facturas: number;
};

/**
 * Borra en orden de dependencias (hijos → padres).
 * No agrega constraints nuevas; solo evita fallos de FK al wipe.
 */
export async function deleteAllData() {
  try {
    await deleteTable("bill_extras");
    await deleteTable("bills");
    await deleteTable("bills_mensuales");
    await deleteTable("contracts");
    await deleteTable("users");
    await deleteTable("extras");
    return true;
  } catch (error) {
    console.error("Error deleting all data:", error);
    throw error;
  }
}

export async function deleteTable(tableName: string) {
  const strategies: Record<string, { column: string; value: string }> = {
    users: { column: "id", value: UUID_NEVER },
    contracts: { column: "id", value: UUID_NEVER },
    bills: { column: "id", value: UUID_NEVER },
    bills_mensuales: { column: "id", value: UUID_NEVER },
    extras: { column: "codigo", value: "" },
    bill_extras: { column: "codigo", value: "" },
  };

  const filter = strategies[tableName];
  if (!filter) {
    throw new Error(`Tabla inválida: ${tableName}`);
  }

  const { error, count } = await supabase()
    .from(tableName)
    .delete({ count: "exact" })
    .neq(filter.column, filter.value);

  if (error) throw error;
  return count ?? 0;
}

async function idsFacturasDelMes(month: Date): Promise<string[]> {
  const { inicio, fin } = rangoMesFacturacionDesdeFecha(month);
  const ids: string[] = [];
  const pageSize = 1000;

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase()
      .from("bills_mensuales")
      .select("id")
      .gte("fecha", inicio)
      .lte("fecha", fin)
      .range(from, from + pageSize - 1);

    if (error) throw error;

    const batch = data ?? [];
    ids.push(...batch.map((row) => row.id));
    if (batch.length < pageSize) break;
  }

  return ids;
}

async function deleteWhereIn(table: string, column: string, ids: string[]) {
  let removed = 0;

  for (let index = 0; index < ids.length; index += CHUNK) {
    const chunk = ids.slice(index, index + CHUNK);
    const { error, count } = await supabase()
      .from(table)
      .delete({ count: "exact" })
      .in(column, chunk);

    if (error) throw error;
    removed += count ?? chunk.length;
  }

  return removed;
}

/** Borra consumos, líneas y cabeceras del mes. El orden evita el error de clave foránea. */
export async function deleteMesFacturacion(month: Date): Promise<BorradoMes> {
  const ids = await idsFacturasDelMes(month);
  if (ids.length === 0) {
    return { extras: 0, lineas: 0, facturas: 0 };
  }

  const extras = await deleteWhereIn("bill_extras", "factura_id", ids);
  const lineas = await deleteWhereIn("bills", "factura_mensual_id", ids);
  const facturas = await deleteWhereIn("bills_mensuales", "id", ids);

  return { extras, lineas, facturas };
}

export async function deleteFacturasMensualesByMonth(month: Date) {
  const result = await deleteMesFacturacion(month);
  return result.facturas;
}

export async function deleteBillsByMonth(month: Date) {
  const ids = await idsFacturasDelMes(month);
  if (ids.length === 0) return 0;
  return deleteWhereIn("bills", "factura_mensual_id", ids);
}

export async function deleteBillExtrasByMonth(month: Date) {
  const ids = await idsFacturasDelMes(month);
  if (ids.length === 0) return 0;
  return deleteWhereIn("bill_extras", "factura_id", ids);
}
