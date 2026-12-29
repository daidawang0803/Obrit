import {Journal} from './store.js';
import {mkdirSync} from 'node:fs';
if(!process.argv[2])throw Error('请指定 experiments 目录');
mkdirSync('.obrit',{recursive:true});
const db=new Journal('.obrit/journal.db');
try{console.log(db.research.sync(process.argv[2]));}finally{db.close();}
