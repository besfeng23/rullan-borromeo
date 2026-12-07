export const many = async (db, sql, params = []) =>
  (await db.query(sql, params)).rows;
export const one = async (db, sql, params = []) =>
  (await many(db, sql, params))[0];
export function transaction(store, ctx, fn) {
  return store.transaction(async (db) => {
    await db.query("SET LOCAL ROLE legal_platform_runtime");
    await db.query("SET LOCAL search_path TO legal_platform,pg_catalog");
    await db.query(
      "SELECT set_config('lp.plane',$1,true),set_config('lp.firm',$2,true),set_config('lp.actor',$3,true),set_config('lp.email',$4,true)",
      [
        ctx.plane,
        ctx.firm || "",
        ctx.actor || "public",
        ctx.verified === true ? ctx.email || "" : "",
      ],
    );
    return fn(db);
  });
}
export async function audit(db, ctx, action, resource) {
  await db.query(
    "INSERT INTO audit(firm,actor,action,resource) VALUES($1,$2,$3,$4)",
    [ctx.firm || null, ctx.actor || "public", action, String(resource)],
  );
}
