// For `node --test` and `run()` of node:test.
import path from 'node:path';
import write from './write.cjs';
export default async function* (events) {
  const open = new Map();
  for await (const { type, data } of events) {
    const file = data.file ? path.relative(process.cwd(), data.file) : '';
    if (type === 'test:start') {
      const names = open.get(file) ?? [];
      names.length = data.nesting;
      names.push(data.name);
      open.set(file, names);
    } else if (type === 'test:pass' || type === 'test:fail') {
      if (data.details?.type === 'suite' && type === 'test:pass') continue;
      const above = (open.get(file) ?? []).slice(0, data.nesting), e = data.details?.error;
      write([file, ...above, data.name], data.skip !== undefined || data.todo !== undefined ? 'skip' : type === 'test:pass' ? 'pass' : 'fail', e?.cause ?? e);
    } else if (type === 'test:stderr' || type === 'test:stdout') yield data.message;
  }
}
