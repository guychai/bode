import path from 'node:path';
import write from './write.cjs';
export default class {
  onTestModuleEnd(module) {
    const file = path.relative(process.cwd(), module.moduleId);
    for (const e of module.errors()) write([file], 'fail', e);
    for (const t of module.children.allTests()) {
      const { state, errors } = t.result();
      write([file, t.fullName], state === 'passed' ? 'pass' : state === 'failed' ? 'fail' : 'skip', errors?.[0]);
    }
  }
}
