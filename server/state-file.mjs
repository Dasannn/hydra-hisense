import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {dirname} from 'node:path';

// One web process owns each state file; callers keep network work outside transactions.
export function createStateFile(path,initial){
  let value,tail=mkdir(dirname(path),{recursive:true,mode:0o700}).then(async()=>{
    try{value=JSON.parse(await readFile(path,'utf8'));}
    catch(error){if(error.code!=='ENOENT')throw error;value=structuredClone(initial);}
  });
  const ready=tail;
  return {
    async read(){await ready;await tail;return structuredClone(value);},
    change(update){
      const task=tail.catch(()=>{}).then(async()=>{
        await ready;const next=structuredClone(value),result=update(next);
        if(result&&typeof result.then==='function')throw new TypeError('State transactions must be synchronous');
        await writeFile(path+'.next',JSON.stringify(next),{mode:0o600});await rename(path+'.next',path);value=next;
        return structuredClone(result);
      });
      tail=task.then(()=>{},()=>{});return task;
    }
  };
}
