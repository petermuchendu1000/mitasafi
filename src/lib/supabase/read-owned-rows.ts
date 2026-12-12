/** Read a caller-scoped query in ascending ID order without a silent row cap. */
export async function readOwnedRows<Row extends { id: string | null }>(
  readPage: (
    after: string | null,
  ) => PromiseLike<{ data: Row[] | null; error: unknown }>,
) {
  const rows: Row[] = [];
  let after: string | null = null;
  for (;;) {
    const { data, error } = await readPage(after);
    if (error || !data) return null;
    if (data.length === 0) return rows;
    const last = data[data.length - 1].id;
    if (!last || (after && last <= after)) return null;
    rows.push(...data);
    after = last;
  }
}
