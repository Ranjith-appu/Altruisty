/**
 * Turns an array of objects into a CSV string. Handles commas, quotes,
 * and newlines inside values by quoting and escaping per RFC 4180 —
 * no external dependency needed for something this small.
 */
function toCsv(rows, columns) {
  const escape = (val) => {
    if (val === null || val === undefined) return '';
    const str = String(val);
    if (/[",\n]/.test(str)) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  };

  const header = columns.map((c) => escape(c.label)).join(',');
  const body = rows
    .map((row) => columns.map((c) => escape(c.get(row))).join(','))
    .join('\n');

  return header + '\n' + body;
}

module.exports = { toCsv };
