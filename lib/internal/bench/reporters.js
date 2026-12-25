'use strict';
// What turns records into text: a table, or a line of JSON each.
const { Transform } = require('stream');

function toJSONValue(value, seen) {
  if (typeof value === 'bigint') return `${value}`;
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((v) => toJSONValue(v, seen));
  if (value instanceof Error || sys.kindOf(value) === 'Error') {
    const { name, message, stack, code, cause, errors } = value;
    return { __proto__: null, name, message, stack, code, cause: toJSONValue(cause, seen), errors: toJSONValue(errors, seen) };
  }
  const out = { __proto__: null };
  for (const key of Object.keys(value)) out[key] = toJSONValue(value[key], seen);
  return out;
}
async function* json(source) { for await (const record of source) yield `${JSON.stringify(toJSONValue(record, new Set()) ?? null)}\n`; }

const cell = (value) => String(value).replaceAll('\r', '\\r').replaceAll('\n', '\\n').replaceAll('|', '\\|');
function showName({ name, params }) {
  const list = Object.entries(params).map(([key, value]) => `${cell(key)}=${cell(JSON.stringify(value))}`);
  return list.length === 0 ? cell(name) : `${cell(name)} [${list.join(', ')}]`;
}
function showRate(rate) {
  if (!Number.isFinite(rate)) return '-';
  const [divisor, prefix] = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k']].find(([d]) => Math.abs(rate) >= d) ?? [1, ''];
  const scaled = rate / divisor, size = Math.abs(scaled);
  return `${size > 0 && size < 1 ? scaled.toPrecision(3) : scaled.toFixed(2)}${prefix} ops/s`;
}
function showResult(data) {
  const { error, samples, skip, summary } = data, start = `${showName(data)} | ${skip === undefined ? samples.length : 0} |`;
  if (skip !== undefined) return `${start} - | - | - | skipped${typeof skip === 'string' && skip !== '' ? `: ${cell(skip)}` : ''}\n`;
  if (error !== undefined) return `${start} - | - | - | error: ${cell(error?.message ?? error)}\n`;
  const { mean, median, confidenceInterval: { lower, upper }, coefficientOfVariation, skewness } = summary;
  const warnings = [];
  if (Number.isFinite(coefficientOfVariation) && coefficientOfVariation > 0.05) warnings.push('noisy');
  if (Number.isFinite(skewness) && Math.abs(skewness) > 1) warnings.push('skewed');
  return `${start} ${showRate(mean)} | [${showRate(lower)}, ${showRate(upper)}] | ${showRate(median)} | ${warnings.join(', ')}\n`;
}
class SpecReporter extends Transform {
  #results = ''; #diagnostics = ''; #reported = false;
  constructor() { super({ __proto__: null, writableObjectMode: true }); }
  #table() { return `benchmark | samples | mean rate | 95% CI | median rate | warning\n${this.#results}${this.#diagnostics}`; }
  _transform({ type, data }, encoding, callback) {
    if (type === 'bench:complete') this.#results += showResult(data);
    else if (type === 'bench:diagnostic') this.#diagnostics += `diagnostic: ${cell(data.message)}\n`;
    else if (type === 'bench:summary') {
      const { completed, failed, skipped } = data.counts;
      this.#reported = true;
      callback(null, `${this.#table()}\n${completed} completed, ${failed} failed, ${skipped} skipped\n`);
      return;
    }
    callback();
  }
  _flush(callback) { callback(null, this.#reported || this.#results + this.#diagnostics === '' ? undefined : this.#table()); }
}
module.exports = { json, SpecReporter };
