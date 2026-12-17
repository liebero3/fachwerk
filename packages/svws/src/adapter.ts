export interface SqliteReadonlyAdapter {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: ReadonlyArray<string | number | null>,
  ): T[];
  listTables(): Set<string>;
  getTableColumns(table: string): Set<string>;
  close(): void;
}
