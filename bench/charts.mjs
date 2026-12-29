import {readFileSync,writeFileSync} from 'node:fs'
const {memories,planning}=JSON.parse(readFileSync('docs/benchmark-summary.json','utf8'))
const ink='#143730',light='#e3ece7',muted='#48675f',green='#087c64',blue='#446597',gold='#a35224'
const txt=(x,y,value,size=17,color=ink,w=400,anchor='start')=>'<text x="'+x+'" y="'+y+'" fill="'+color+'" font-size="'+size+'" font-weight="'+w+'" text-anchor="'+anchor+'">'+value+'</text>'
const bar=(x,y,width,h,fill)=>'<rect x="'+x+'" y="'+y+'" width="'+width+'" height="'+h+'" rx="3" fill="'+fill+'"/>'
const line=(a,b,c,d)=>'<path d="M'+a+' '+b+'L'+c+' '+d+'" stroke="'+light+'" stroke-width="1.5"/>'
function chart(path,n,title,sub,body,note){
 const svg='<svg xmlns="http://www.w3.org/2000/svg" width="1060" height="560" viewBox="0 0 1060 560" font-family="Segoe UI,Microsoft YaHei,sans-serif"><title>'+title+'</title>'+bar(0,0,1060,560,'#fcfefd')+
 txt(40,38,'OBRIT   /   BENCHMARK      '+n,14,green,700)+txt(40,82,title,30,ink,700)+txt(40,114,sub,17,muted)+body+line(40,506,1020,506)+txt(40,540,note,16,muted)+'</svg>'
 writeFileSync('docs/benchmark-'+path+'.svg',svg+'\n')
}
const small=memories.filter(x=>x.dataset==='new10')
let a=txt(40,158,'策略',16,muted)+txt(316,158,'字段 F1',16,muted)+txt(690,158,'整题完全匹配率',16,muted)
for(const [i,r] of small.entries()){
 const y=190+i*48
 a+=txt(40,y+6,r.g+'   '+['关键词','本地 RRF','纯向量','RRF + 千问','路由及重排','恢复历史主题','恢复历史 + 千问'][i],18)
 for(const [x,v,c] of [[316,r.f1,green],[690,r.em,blue]]){
  a+=bar(x,y-7,240,14,light)+bar(x,y-7,v*240,14,c)+txt(x+254,y+6,(100*v).toFixed(1)+'%',18,c,600)
 }
}
chart('retrieval','01','恢复历史主题后，加入千问向量没有增加整题命中','60 个冻结合成问题 · 10 字段档案 · 横条全长为 100%',a,'F 和 G 均为 41 / 60。额外返回无关字段也会导致整题不匹配。')
const names=['单规划','单规划 + 审核','双路串行 + 审核','双路并行 + 审核','完整增强协作','单规划增强¹']
let b=txt(40,158,'策略',16,muted)+txt(280,158,'平均耗时 / 秒',16,muted)+txt(665,158,'100 题估算费用 / 元',16,muted)
for(const [i,r] of planning.entries()){
 const y=195+i*54
 b+=txt(40,y+6,r.g+'   '+names[i],18)
 for(const [x,v,d,max,c] of [[280,r.mean/1000,2,4,green],[665,r.cny,4,.07,blue]]){
  b+=bar(x,y-8,250,16,light)+bar(x,y-8,v/max*250,16,c)+txt(x+266,y+6,v.toFixed(d),18,c,600)
 }
}
chart('latency','02','相同调用量下，并行把平均耗时从 3.37 秒降到 1.94 秒','每组 100 题 · C 和 D 各 300 次模型调用 · 两列分别从零起算',b,'¹ S 为事后补充对照。耗时含任务内排队与本机执行，费用按项目费率估算。')
let c=txt(45,159,'成功率',15,muted)+txt(985,489,'每 100 题估算费用 / 元',16,muted,400,'end')
for(let v=0;v<=80;v+=20){
 const y=435-v*3.5
 c+=line(125,y,989,y)+txt(106,y+5,v+'%',15,muted,400,'end')
}
for(let i=0;i<=7;i++){
 const x=125+i*122
 c+=line(x,155,x,435)+txt(x,459,(i*.01).toFixed(2),15,muted,400,'middle')
}
for(const [i,r] of planning.entries()){
 const x=125+r.cny*12200,y=435-r.rate*350,col=i===4?green:i===5?gold:blue
 const [dx,dy]=[[-18,-19],[16,17],[-18,-16],[-18,27],[-20,6],[18,6]][i]
 c+='<circle cx="'+x+'" cy="'+y+'" r="8" fill="'+col+'" stroke="white" stroke-width="2"/>'+txt(x+dx,y+dy,r.g+' '+names[i]+'  '+r.success+'%',16,col,600,dx<0?'end':'start')
}
chart('tradeoff','03','增强单规划成本更低，完整协作通过的任务更多','每点代表相同 100 道合成题 · 成功需同时通过依赖校验与全部任务断言',c,'¹ S 是补充对照，与 E 相差 12 个百分点，配对 95% 区间为 0 至 24 个百分点。')
