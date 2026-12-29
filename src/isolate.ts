import {spawnSync} from 'node:child_process';
import {readFileSync,statSync} from 'node:fs';
import {digest} from './plans.js';

// Local CLI only. No mounts, credentials, network, shell or automatic pull.
const [flag,image,file]=process.argv.slice(2);
if(flag!=='--approve-python'||!/^sha256:[a-f0-9]{64}$/.test(image)||!file)
  throw Error('请人工审核后使用 --approve-python 镜像ID 测试脚本.py');
const stat=statSync(file);
if(!stat.isFile()||!stat.size||stat.size>65536)throw Error('请使用 64 KiB 以内的单文件测试');
const input=readFileSync(file);
const name='obrit-'+crypto.randomUUID();
console.log('SHA-256',digest(input));
const result=spawnSync('docker',['run','--pull=never','--rm','--name',name,'-i','--network=none',
  '--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--pids-limit=32',
  '--memory=128m','--cpus=0.5','--user=65534:65534','--workdir=/tmp','--entrypoint=python',
  image,'-I','-S','-B','-'],{input,timeout:15000,maxBuffer:65536,windowsHide:true});
if(result.error){
  spawnSync('docker',['rm','-f',name],{timeout:5000,windowsHide:true});
  throw Error('容器运行失败、超时或输出过长');
}
console.log(JSON.stringify({exit:result.status,out:result.stdout.toString(),err:result.stderr.toString()}));
process.exitCode=result.status??1;
