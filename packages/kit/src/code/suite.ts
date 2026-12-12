import type { CodemodeResult } from '@zf/tools';
import { z } from 'zod';
import { isTest } from './paths.ts';
import type { Project } from './workspace.ts';
import type { Report } from './program.ts';

const results = z.array(
  z.strictObject({ file: z.string(), ok: z.boolean(), error: z.string().optional() }),
);
export const selectedTests = (project: Project, file?: string): string[] => {
  const tests = Object.keys(project.files)
    .filter((f) => isTest(f) && (!file || file === f))
    .sort();
  if (!tests.length) {
    throw new Error('No matching tests. Add tests/*.test.ts exporting test() first.');
  }
  return tests;
};
// Import only known virtual modules. The normal compiler checks every test before loading any module.
export const suiteSource = (files: readonly string[]): string => {
  const imports = files.map(
    (file, i) => `import {test as test${i}} from ${JSON.stringify('./' + file)};`,
  );
  const pairs = files.map((file, i) => `[${JSON.stringify(file)},test${i}]`);
  return `${imports.join('\n')}
 export async function main(){
   const results=[];
   for(const [file,run] of [${pairs.join(',')}] as const){
     try{
       const answer:unknown=await run();
       if(answer!==undefined&&answer!==true)throw new Error('Expected test() to return true or void');
       results.push({file,ok:true});
     }catch(error){results.push({file,ok:false,error:String(error).slice(0,512)});}
   }
   return results;
 }`;
};
export const testReport = (
  project: Project,
  result: Extract<CodemodeResult, { ok: true }>,
  files: readonly string[],
): Report => {
  const rows = results.safeParse(result.value);
  if (
    !rows.success ||
    rows.data.length !== files.length ||
    rows.data.some((r, i) => r.file !== files[i])
  ) {
    return { ok: false, status: 'failed', text: 'Test suite did not return all results' };
  }
  const passed = rows.data.filter((r) => r.ok).length;
  const partial = files.length === 1 && Object.keys(project.files).filter(isTest).length > 1;
  const tests = {
    passed,
    failed: files.length - passed,
    ...(partial && files[0] ? { file: files[0] } : {}),
  };
  const output = { ...tests, results: rows.data };
  const workspace = { ...project, state: { ...project.state, tests } };
  return {
    ok: !tests.failed,
    workspace,
    output,
    text: JSON.stringify(output),
    status: tests.failed ? 'failed' : 'completed',
  };
};
