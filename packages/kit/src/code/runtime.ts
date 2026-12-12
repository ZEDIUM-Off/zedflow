import { buildSync } from 'esbuild';

// Bundle only fixed, host-owned dependencies. No workspace path or text reaches esbuild.
const libraries = `
import {encode,decode} from '@toon-format/toon';
import {csvFormat,tsvFormat,csvParseRows,tsvParseRows} from 'd3-dsv';
const rows = parse => text => {
  const [header,...data] = parse(text);
  return data.map(row => Object.fromEntries(header.map((key,i)=>[key,row[i]??''])));
};
export const fmt={json:JSON.stringify,toon:encode,csv:csvFormat,tsv:tsvFormat};
export const parse={json:JSON.parse,toon:decode,csv:rows(csvParseRows),tsv:rows(tsvParseRows)};
export * as xstate from 'xstate';
export * as zod from 'zod';`;

// XState schedules delayed transitions on the VM clock. Only the wait crosses the bridge.
const platform = `
class AbortController {
  constructor(){
    const listeners=new Set();
    this.signal={aborted:false, addEventListener:(_,fn)=>listeners.add(fn),removeEventListener:(_,fn)=>listeners.delete(fn)};
    this.abort=reason=>{if(this.signal.aborted)return;this.signal.aborted=true;this.signal.reason=reason;
      for(const listener of listeners)listener.call(this.signal,{type:'abort',target:this.signal}); listeners.clear()};
  }
}
const setTimeout=(fn,ms=0,...args)=>{
  const timer={}; __clock(ms).then(()=>{if(!timer.stopped)fn(...args)});return timer;
};
const clearTimeout=timer=>{if(timer) timer.stopped=true};
`;

let runtime: string | undefined;
export const runtimeSource = (): string => {
  if (runtime === undefined) {
    const output = buildSync({
      stdin: { contents: libraries, resolveDir: import.meta.dirname },
      bundle: true,
      format: 'iife',
      globalName: '__zf',
      write: false,
      platform: 'browser',
      minify: true,
      target: 'es2022',
    });
    runtime = `${platform}\n${output.outputFiles[0]?.text}\nconst {fmt,parse}=__zf;\n`;
  }
  return runtime;
};

export const runtimeDeclarations = `
declare function text(value:unknown):void;
declare function exit():never;
declare function store(key:string,value:unknown):void;
declare function load(key:string):unknown;
declare const console: { log(...args:unknown[]):void; warn(...args:unknown[]):void; error(...args:unknown[]):void };
type Row = Record<string,string|number|boolean|null>;
declare var fmt:{json(value:unknown):string;toon(value:unknown):string;csv(rows:Row[]):string;tsv(rows:Row[]):string};
declare var parse:{json(value:string):unknown;toon(value:string):unknown;csv(value:string):Record<string,string>[];tsv(value:string):Record<string,string>[]};
`;

export const runtimeModules = {
  xstate: { declaration: "export * from 'xstate';", expression: '__zf.xstate' },
  zod: { declaration: "export * from 'zod';", expression: '__zf.zod' },
  'zf:utils': {
    declaration:
      'export const fmt:typeof globalThis.fmt; export const parse:typeof globalThis.parse;',
    expression: '({fmt,parse})',
  },
};
