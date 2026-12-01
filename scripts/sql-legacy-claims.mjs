// Adapta únicamente fixtures antiguas; si hay claims completas el test es dueño
// de la sesión y nunca se reescribe. No modifica comentarios ni strings SQL.
export function adaptLegacyClaims(sql) {
  if (/\bset_config\s*\(\s*'request\.jwt\.claims'\s*,/i.test(sql)) return sql;

  const target = /^set_config\s*\(\s*'request\.jwt\.claim\.sub'\s*,/i;
  let output = "";
  for (let i = 0; i < sql.length;) {
    if (sql.startsWith("--", i)) {
      const end = sql.indexOf("\n", i);
      const next = end < 0 ? sql.length : end;
      output += sql.slice(i, next); i = next; continue;
    }
    if (sql.startsWith("/*", i)) {
      let depth = 1, j = i + 2;
      while (j < sql.length && depth) {
        if (sql.startsWith("/*", j)) { depth++; j += 2; }
        else if (sql.startsWith("*/", j)) { depth--; j += 2; }
        else j++;
      }
      output += sql.slice(i, j); i = j; continue;
    }
    if (sql[i] === "'") {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "'" && sql[j + 1] === "'") { j += 2; continue; }
        if (sql[j++] === "'") break;
      }
      output += sql.slice(i, j); i = j; continue;
    }
    const match = (i === 0 || !/[\w.]/.test(sql[i - 1])) && sql.slice(i).match(target);
    if (match) { output += "pg_temp.trz30_legacy_sub("; i += match[0].length; continue; }
    output += sql[i++];
  }
  return output;
}
