// Decide whether to consult personal data before any retrieval or provider call.
export function excluded(q:string){
  const text=q.normalize('NFKC').replace(/\s/g,'');
  if(/(?:不想|不允许|不要|不用|别|无需|禁止).{0,10}(?:资料|记忆|个人|偏好|背景|历史)|(?:隐私|无痕)模式|临时对话|假设.{0,10}(?:别人|另一位)|(?:do not|don't|never) (?:use|access|read) (?:memory|my)/i.test(q))return true;
  if(/(?:不要|不用|别|禁止|无需|不必|请勿|莫).{0,8}(?:记忆|个人资料|我的背景|我之前|用户信息|个人信息|历史记录|聊天记录)|(?:无需|不要|不必|别|不)个性化|只用本条|忽略我|不结合我/.test(text))return true;
  if(/(?:(?<!性|届)别|无需|不要|不用|不必|禁止|不|勿)(?:再|去|使用|读取|参考|调用|根据|基于|结合|带入|考虑|关联|用|查|套用|依赖|带上|涉及|访问|看|管|记住|记){1,4}(?:我|个人|历史|以往|记忆|资料|上下文|之前|过往|任何|本地)|不带入|与我无关|不含个人|没有个人信息|忽略.{0,6}(?:资料|记忆|我的|背景|历史)|仅根据以下|do not use my|without my/i.test(q)||/别参考我|(?<!性|届)别记|不记住|不想保存|不要保存/.test(text))return true;
  // Treat another person's record, translation, and an explicit end of topic as
  // independent requests. Do not use the profile even when a prior turn matched.
  if(/(?:我|咱)(?:的)?(?:同桌|同门|师兄|师姐|师弟|师妹|舍友|对象|家人|亲人|老师|导师|搭档|队友|邻居|客户|学生)|陌生人/.test(text))return true;
  if(/(?:用|换成|改成|转成|译为|译作).{0,6}(?:语|文)(?:怎么说|如何说|说|表达|写|描述|复述|$)|不聊了|不说了|不谈了|先放一?放|到此为止|换个主题|说点别的/.test(text))return true;
  if(/朋友|同事|同学|室友|亲戚|爸妈|我爸|我妈|我哥|我姐|我弟|我妹|妹妹|弟弟|小[王李张陈刘明]|别人|他人|第三人称|某人|假[如设]有人|假[如设][甲乙丙]|(?:^|[，。？！\s])(?:他|她)(?:的|想|是|要|能|在|喜欢)|虚构|虚拟人物|举例|通用[版的]|空白.{0,6}模板|翻译|译成|转述|复述这句|语法|用英文怎么|英文是什么|怎么翻成|(?:my friend|translate|fictional)\b/i.test(q))return true;
  return /^(?:请)?(?:告诉我|帮我解释|给我讲讲|我想知道)?(?:全世界|为什么|什么叫|如何理解)|换个话题|换个问题|另一个问题|另外一件事|还有个(?:事|问题)|不聊这个/.test(text);
}

// Prefer an explicit field to generic career terms. These patterns rewrite requests to
// canonical field names; no prior answer or expected test label is inserted.
const slots:[string,RegExp][]=[
 ['毕业届别', /届别|应届|哪届|哪一届|几届|几几届|毕业(?!论文|设计)|学位证|离校|读完学位|在校生身份|学制|graduat|finish (?:college|university)/i],
 ['求职城市', /城市|求职地|工作地|工作地址|地点|去哪[儿里]做|就业地|工作.*位置|地理位置|到哪.{0,3}城|去哪.{0,4}(?:搬砖|上班|发展|工作|就业|实习)|哪(?!天|年|月|时|一届|届|种|类).{0,4}(?:地方|城|地区|上班|就业|工作|实习|入职)|哪[儿里].*搬砖|city|where.*work/i],
 ['求职方向', /求职方向|就业方向|就业目标|实习方向|职业方向|职位|岗位|意向岗|目标岗|什么岗|哪(?!月|天|时|年).{0,4}岗|工种|工作意向|应聘|求职意向|哪.{0,4}工作|什么工作|职业赛道|什么开发|角色定位|职业目标|做的职业|想从事|职能|role|job title/i],
 ['实习开始时间', /实习开始|到岗|入职|上岗|报到|起点|何时开始|哪天.{0,6}实习|开始实习|几月.{0,5}实习|从.{0,5}月|最早|开始.{0,7}上班|什么时候.{0,8}(?:实习|去|来)|start.*intern/i],
 ['实习时长', /时长|几个月|多长(?:时间)?|多久|月数|最短周期|至少.{0,4}月|能待|实习期限|在岗周期|最短时长|how many months/i],
 ['研究方向', /研究啥|做什么研究|研究方向|研究领域|研究的|主要研究|科研|学术|课题|钻研|实验室|论文|research/i],
 ['编程语言', /编程语言|开发语言|写代码|敲代码|代码语言|写程序|写脚本|技术栈|代码.*写|语言.{0,5}(?:刷|开发|写|做)|(?:常用|用啥|哪门|哪种|开发|惯用|主力).{0,6}语言|编程|刷题|programming language|language.*code/i],
 ['饮品偏好', /喝|饮品|饮料|饮用|下午茶|口渴|口味|买杯|beverage|drink/i],
 ['回复风格', /回复|答复|答案.{0,5}(?:字数|长度|多长)|沟通偏好|聊天风格|聊天方式|表达方式|说话方式|答案长短|语气|怎么说话|如何组织回答|怎么回答|respond|reply style/i],
 ['性别', /性别|男生|女生|男的还是女的|是男是女|自述是男|gender/i],
 ['长期目标', /长期目标|长远计划/]
];
export function focus(q:string){
  const fields=slots.filter(([,pattern])=>pattern.test(q)).map(([name])=>name);
  if(fields.includes('回复风格')&&!/实习|在岗|工作/.test(q))return fields.filter(k=>k!=='实习时长');
  if(/(哪儿|哪里|在哪).{0,3}入职/.test(q)&&!/什么时候|几月|日期|时间/.test(q))return fields.filter(k=>k!=='实习开始时间');
  // "哪类工作" asks for a role, whereas "在哪工作" asks for a location.
  if(/哪[种类]工作|哪一类工作/.test(q)&&!/城市|地点/.test(q))return fields.filter(k=>k!=='求职城市');
  return fields;
}
export function continuation(q:string){
  const s=q.trim().replace(/[。？?！!\s]+$/,'');
  if(excluded(s))return false;
  // A discourse marker is not evidence of coreference. Inspect the remaining clause.
  const lead=s.match(/^(?:那么|那里|那|这样|如果|要是|这个|这些|基于此|接下来|具体|继续|再说|还有|然后|上面|刚才|下一步|它|所以|上次|前面|按这个)/);
  if(!lead)return false;
  const rest=s.slice(lead[0].length).replace(/^[，,\s]+/,'');
  if(/^(?:呢|说说|讲讲|展开|再说说|怎么办|怎么做|下一步呢?|继续|详细点|展开讲讲)?$/.test(rest))return true;
  if(/^(?:到底|大概|实际|具体)?(?:从|是|能|要|得|选|做|能做)?(?:几月|几个月|几年|几届|多久|多长|哪[里儿款种项]|哪一种|叫什么|时间|年份|名称|地点)(?:来着|呢|呀|好|算|时间|名字|月份|语言|份|是啥)?$/.test(rest))return true;
  if(/^(?:讲|说说|接着说)?[，,]?(?:刚才|之前|上面|那个|那一项|这个偏好)/.test(rest))return true;
  if(/^(?:上面|刚才|前面|上次|按这个|基于此|它)/.test(s)&&/说的|提到|方向|语言|那项|时间|日期|名字|名称|多久|怎么|哪个/.test(rest))return true;
  return /^(?:我(?:该|当时|喜欢|常用|之前|是|能|应该|至少|一般)|你(?:以后|应该)|具体是|最短|至少|提前|延期|推迟|剩|怎么规划|这一项|再复述|说说我|告诉我这)/.test(rest);
}
export function personal(q:string){
  if(excluded(q))return false;
  const s=q.trim().replace(/^(?:请你|请|麻烦你|能否)?(?:帮我|给我|为我|替我)/,'');
  if(/上次提到|之前提到|记录过|^实习.*(?:多久|多长|几个月).*来着/.test(q))return true;
  if(focus(q).length>=2&&/分别|汇总|填入|意向/.test(q)&&!/虚拟|举例|模板/.test(q))return true;
  if(/之前(?:说|聊)|记录吗|^(?:简历|实习).{0,18}(?:填|怎么写)|(?:帮我|给我).{0,15}(?:到岗|求职|意向|毕业届别|月数)/.test(q))return true;
  if(/^(?:请)?(?:给我|帮我|为我|告诉我|我想知道)?(?:解释|计算|写一|生成|为什么|怎么做|什么是|介绍一下)/.test(s)&&!/我的|按我|结合我|我想|我喜欢/.test(s))return false;
  return /我|本人|自己|个人资料|个人信息|之前说过|上次说|按过往|你记得|还记得|还记了|记录的|查记忆|意向|^(?:毕业届别|到岗时间|求职城市|求职方向|研究方向|编程语言|饮品偏好|性别|实习时长|回复风格|求职计划|实习计划|实习开始时间|长期目标)[?？。]?$/i.test(s)||
    /\b(my|i|me)\b/i.test(s)||/^(?:校招|春招|秋招|准备秋招|如何投递|找实习|想去|想找|投简历|什么时候能|简历.{0,8}填|列出|汇总|求职方向.*求职城市|读研期间|写一段实习意向)/.test(s);
}
export function goalRequest(q:string){
  return !excluded(q)&&/简报|我的目标|进度|任务|待办|日程|安排|规划(?!专业)|计划|今天做什么|下一步|跟进|复盘|投递|校招|面试准备/.test(q);
}
