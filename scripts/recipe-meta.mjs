/**
 * 根据菜名与分类，推导用于「智能推荐 / 筛选 / 搜索」的轻量元数据。
 * 说明：图片本身已经包含完整做法与真实难度；这里的时间、难度、辣度、标签
 * 是为浏览与推荐做的启发式估算，不参与做法展示。
 */

export const CATEGORY_ORDER = [
  'meat_dish',
  'vegetable_dish',
  'aquatic',
  'staple',
  'soup',
  'breakfast',
  'dessert',
  'drink',
  'semi_finished',
];

export const CATEGORY_META = {
  meat_dish: { name: '荤菜', short: '肉', desc: '无肉不欢', color: '#d9532f' },
  vegetable_dish: { name: '素菜', short: '蔬', desc: '清爽解腻', color: '#5c9a45' },
  aquatic: { name: '水产', short: '鲜', desc: '鱼虾蟹贝', color: '#2487a0' },
  staple: { name: '主食', short: '饭', desc: '吃饱要紧', color: '#cf9235' },
  soup: { name: '汤粥', short: '汤', desc: '暖暖胃', color: '#a8784e' },
  breakfast: { name: '早餐', short: '早', desc: '唤醒清晨', color: '#dba433' },
  dessert: { name: '甜品', short: '甜', desc: '来点甜的', color: '#cf6490' },
  drink: { name: '饮品', short: '饮', desc: '喝点什么', color: '#448cb8' },
  semi_finished: { name: '半成品', short: '快', desc: '懒人救星', color: '#818a99' },
};

export const TAG_ORDER = ['快手', '下饭', '硬菜', '清爽', '香辣', '暖胃', '甜口', '解馋', '轻食'];

export const PRESET_KEYS = ['all', 'meal', 'quick', 'light', 'hearty', 'night'];

/** 原始目录名 -> 分类 key */
const DIR_TO_CAT = {
  meat_dish: 'meat_dish',
  vegetable_dish: 'vegetable_dish',
  aquatic: 'aquatic',
  staple: 'staple',
  soup: 'soup',
  breakfast: 'breakfast',
  dessert: 'dessert',
  drink: 'drink',
  'semi-finished': 'semi_finished',
  // 蘸料 / 酱料分类已从应用中移除；保留映射，生成资源时会跳过这些菜谱
  condiment: 'condiment',
};

/** 少量明显跨类的菜谱做归类修正（不移动原始图片） */
const CATEGORY_OVERRIDES = {
  清蒸鳜鱼: 'aquatic',
  芥末罗氏虾: 'aquatic',
  豆豉鲮鱼油麦菜: 'vegetable_dish',
  鱼香茄子: 'vegetable_dish',
  番茄红酱: 'condiment',
  台式卤肉饭: 'staple',
  羊排焖面: 'staple',
};

export function resolveCategory(dirName, name) {
  return CATEGORY_OVERRIDES[name] || DIR_TO_CAT[dirName] || dirName;
}

const has = (re, s) => re.test(s);

/* ------------------------------- 用时估算 ------------------------------- */

function estimateTime(name, cat) {
  // 先处理最明确的烹饪方式
  if (has(/空气炸锅/, name)) {
    if (has(/鸡翅/, name)) return 40;
    if (has(/羊排/, name)) return 30;
    return 15;
  }
  if (has(/微波炉/, name)) {
    if (has(/煲仔饭/, name)) return 15;
    if (has(/荷包蛋|太阳蛋/, name)) return 4;
    if (has(/蒸蛋|鸡蛋羹/, name)) return 8;
    return 10;
  }
  if (has(/速冻/, name)) return 12;
  if (has(/懒人蛋挞/, name)) return 15;
  if (has(/半成品/, name)) return 10;
  if (cat === 'semi_finished') {
    if (/凉皮/.test(name)) return 8;
    if (/薯条/.test(name)) return 15;
    if (/火锅底料/.test(name)) return 15;
    return 15;
  }

  if (cat === 'drink') {
    if (/^酸梅汤$/.test(name)) return 40;
    if (has(/酒酿|醪糟/, name)) return 20;
    if (has(/奶茶|杨枝甘露|冰粉|冬瓜茶/, name)) return 15;
    if (has(/莫吉托|金菲士|金汤力|长岛冰茶|海边落日|可乐桶|轰炸机/, name)) return 8;
    return 10;
  }

  if (cat === 'dessert') {
    if (has(/冰淇淋/, name)) return 240;
    if (has(/提拉米苏/, name)) return 270;
    if (has(/椰奶冻/, name)) return 200;
    if (has(/龟苓膏/, name)) return 120;
    if (has(/蜂蜜面包/, name)) return 150;
    if (has(/雪媚娘/, name)) return 60;
    if (has(/戚风|红柚蛋糕|魔芋蛋糕/, name)) return 70;
    if (has(/巴斯克/, name)) return 45;
    if (has(/饼干|司康/, name)) return 40;
    if (has(/蛋挞|炸鲜奶|反沙芋头/, name)) return 30;
    return 45;
  }

  if (cat === 'soup') {
    if (has(/腊八粥/, name)) return 60;
    if (has(/银耳莲子粥/, name)) return 50;
    if (has(/皮蛋瘦肉粥/, name)) return 40;
    if (has(/米粥|小米粥/, name)) return 30;
    if (has(/菌菇炖乳鸽|羊肉汤/, name)) return 75;
    if (has(/排骨汤|陈皮排骨/, name)) return 60;
    if (has(/玉米排骨汤|昂刺鱼豆腐汤|罗宋汤/, name)) return 45;
    if (has(/生汆丸子汤/, name)) return 30;
    if (has(/奶油蘑菇汤|勾芡香菇汤/, name)) return 25;
    if (has(/西红柿鸡蛋汤|番茄牛肉蛋花汤|紫菜蛋花汤|黄瓜皮蛋汤|金针菇汤|朱雀汤/, name)) return 15;
    return 40;
  }

  if (cat === 'breakfast') {
    if (has(/茶叶蛋|桂圆红枣粥/, name)) return 40;
    if (has(/苏格兰蛋/, name)) return 35;
    if (has(/蒸花卷/, name)) return 20;
    if (has(/蒸水蛋|蒸蛋/, name)) return 12;
    if (has(/煎饺|蛋煎糍粑|燕麦鸡蛋饼/, name)) return 10;
    if (has(/手抓饼|三明治|水煮玉米|温泉蛋|完美水煮蛋|溏心蛋/, name)) return 8;
    if (has(/吐司|牛奶燕麦|美式炒蛋|太阳蛋/, name)) return 5;
    return 8;
  }

  if (cat === 'staple') {
    if (has(/基础牛奶面包/, name)) return 150;
    if (has(/披萨饼皮/, name)) return 90;
    if (has(/手工水饺|鲜肉烧卖/, name)) return 45;
    if (has(/河南蒸面条|豆角焖面|微波炉腊肠煲仔饭/, name)) return 40;
    if (has(/电饭煲蒸米饭|煮锅蒸米饭|日式咖喱饭|咸肉菜饭|蒸卤面/, name)) return 35;
    if (has(/芝麻烧饼|中式馅饼|韭菜盒子|茄子肉煎饼|烙饼|炸酱面|陕西油泼面|意式肉酱面|炒意大利面/, name)) return 30;
    if (has(/炒河粉|炒年糕|炒凉粉|炒馍|韩式拌饭|日式肥牛丼饭|照烧鸡腿饭|蛋包饭|老友猪肉粉|肉蛋盖饭|鲣鱼海苔玉米饭/, name)) return 20;
    if (has(/炖?焖面|蒸面条/, name)) return 35;
    if (has(/水饺|馄饨|汤圆|螺蛳粉|西红柿鸡蛋挂面|汤面|火腿饭团|醪糟小汤圆/, name)) return 15;
    if (has(/热干面/, name)) return 12;
    if (has(/米饭|拌面|凉皮|蕨根粉|猪油拌饭/, name)) return 10;
    if (has(/煮泡面/, name)) return 8;
    if (has(/炒方便面/, name)) return 10;
    if (has(/炒饭/, name)) return 15;
    return 20;
  }

  if (cat === 'aquatic') {
    if (has(/清蒸|微波|白灼|葱油桂鱼/, name)) return /生蚝/.test(name) ? 15 : 20;
    if (has(/小龙虾/, name)) return 40;
    if (has(/烤鱼|肉蟹煲|鳊鱼炖豆腐|葱烧海参/, name)) return 45;
    if (has(/红烧|糖醋|水煮|酱炖|啤酒/, name)) return 35;
    if (has(/咖喱炒蟹|油焖大虾/, name)) return 25;
    if (has(/蒜蓉虾|蒜香黄油虾|黄油煎虾|干煎|香煎|芥末黄油|清蒸生蚝|蛏抱蛋/, name)) return 15;
    return 25;
  }

  if (cat === 'vegetable_dish') {
    if (has(/糖拌|油醋|凉拌|皮蛋豆腐/, name)) return 8;
    if (has(/拔丝|地三鲜|烤茄子/, name)) return 30;
    if (has(/炖|干锅|茄子|日本豆腐|金针菇|莴笋叶煎饼|榄菜肉末/, name)) return 22;
    if (has(/清蒸南瓜|话梅煮毛豆|虎皮青椒|葱煎豆腐|椒盐玉米|金钱蛋|家常日本豆腐/, name)) return 15;
    if (has(/蒸箱鸡蛋羹|蒸蛋/, name)) return 15;
    if (has(/鸡蛋羹|酸辣土豆丝|小炒藕丁|上汤娃娃菜|蚝油三鲜菇|家常豆腐/, name)) return 12;
    if (has(/炒滑蛋|炒蛋|西红柿炒鸡蛋|菠菜炒鸡蛋|洋葱炒鸡蛋|西葫芦炒鸡蛋|清炒|蒜蓉|蚝油|白灼|水油焖/, name)) return 10;
    if (has(/鸡蛋羹/, name)) return 12;
    return 15;
  }

  if (cat === 'meat_dish') {
    if (has(/酱牛肉/, name)) return 150;
    if (has(/猪皮冻/, name)) return 180;
    if (has(/带把肘子/, name)) return 150;
    if (has(/虎皮肘子|梅菜扣肉|猪皮冻/, name)) return 100;
    if (has(/老妈蹄花|红烧猪蹄|枝竹羊腩煲|广式萝卜牛腩|柱候牛腩|商芝肉|粉蒸肉|腐乳肉/, name)) return 80;
    if (has(/红烧肉|湖南家常红烧肉|徽派红烧肉|啤酒鸭|乡村啤酒鸭|西红柿牛腩|萝卜炖羊排|新疆大盘鸡/, name)) return 60;
    if (has(/冷吃兔|血浆鸭|湘祁米夫鸭|香辣鸡爪煲|无骨鸡爪/, name)) return 45;
    if (has(/简易红烧肉|糖醋排骨|白菜猪肉炖粉条|土豆炖排骨|猪肉烩酸菜|黄焖鸡|煎烤羊排|意式烤鸡/, name)) return 40;
    if (has(/烤鸡翅|甜辣烤全翅|老式锅包肉|香煎五花肉|带鱼?/, name)) return 30;
    if (has(/凉拌鸡丝/, name)) return 15;
    if (has(/黑椒牛柳|尖椒炒牛肉|孜然牛肉|小炒黄牛肉|牛排|咖喱肥牛|椒盐排条|咕噜肉|荔枝肉|醉排骨|糖醋里脊/, name)) return 20;
    if (has(/口水鸡|麻辣香锅|水煮牛肉|水煮肉片|肉饼炖蛋|香菇滑鸡|姜葱捞鸡|奶酪培根通心粉/, name)) return 25;
    if (has(/回锅肉|小炒肉|辣椒炒肉|农家一碗香|鱼香肉丝|宫保鸡丁|黄瓜炒肉|茭白炒肉|洋葱炒猪肉|青椒土豆炒肉|瘦肉土豆片|小炒鸡肝|蒜苔炒肉末|香干肉丝|贵州辣子鸡|干煸仔鸡|鱼香茄子|麻婆豆腐|蚂蚁上树/, name)) return 20;
    return 30;
  }

  return 20;
}

/* ------------------------------- 难度估算 ------------------------------- */

function estimateDiff(name, cat, time) {
  // 5 星：功夫菜 / 从零做起的面点、烘焙、宴客硬菜
  if (has(/带把肘子|虎皮肘子|梅菜扣肉|酱牛肉|商芝肉|手工水饺|鲜肉烧卖|基础牛奶面包|披萨饼皮|戚风蛋糕|红柚蛋糕|苏格兰蛋|雪媚娘/, name)) return 5;
  if (has(/佛跳墙|开水白菜|烤鸭/, name)) return 5;
  // 4 星：需要耐心与火候
  if (has(/粉蒸肉|腐乳肉|猪皮冻|枝竹羊腩煲|广式萝卜牛腩|柱候牛腩|水煮鱼|水煮牛肉|水煮肉片|烤鱼|肉蟹煲|拔丝|老式锅包肉|锅包肉|糖醋排骨|冷吃兔|血浆鸭|湘祁米夫鸭|麻辣香锅|新疆大盘鸡|香辣鸡爪煲|反沙芋头|无厨师机蜂蜜面包|魔芋蛋糕|英式司康|玛格丽特饼干|芋泥雪媚娘|菠萝咖啡特调|长岛冰茶|B52轰炸机|海边落日|金菲士|莫吉托/, name)) return 4;
  // 1 星：几乎不会失败
  if (cat === 'drink') {
    if (has(/特调|莫吉托|金菲士|金汤力|长岛冰茶|海边落日|可乐桶|轰炸机|酸梅汤（半成品加工）/, name)) return 2;
    return 1;
  }
  if (cat === 'semi_finished') return 1;
  if (has(/速冻|空气炸锅|微波炉|懒人|半成品/, name)) return 1;
  if (cat === 'breakfast' && has(/吐司|牛奶燕麦|水煮|温泉蛋|溏心蛋|太阳蛋|完美水煮蛋|美式炒蛋|茶叶蛋|蒸花卷|蒸水蛋/, name)) return 1;
  if (has(/凉拌|糖拌|拍黄瓜|皮蛋豆腐|油醋爆蛋/, name)) return 1;
  if (has(/电饭煲蒸米饭|煮锅蒸米饭|水煮玉米|三明治|手抓饼|煎饺|煮泡面|螺蛳粉|方便面/, name)) return 1;
  // 2 星：基础家常
  if (has(/清炒|炒青菜|蒜蓉|蚝油|白灼|清蒸|水油焖|上汤|西红柿炒鸡蛋|番茄炒蛋|菠菜炒鸡蛋|西葫芦炒鸡蛋|洋葱炒鸡蛋|炒滑蛋|炒蛋|鸡蛋羹|蒸蛋|酸辣土豆丝|蛋炒饭|扬州炒饭|火腿饭团|汤面|拌面|挂面|葱油拌面|麻油拌面|老干妈拌面|热干面|白灼虾|清蒸鲈鱼|清蒸生蚝|香煎|黄油煎虾|清蒸南瓜|紫菜蛋花汤|西红柿鸡蛋汤|番茄牛肉蛋花汤|金针菇汤|黄瓜皮蛋汤|朱雀汤|米粥|小米粥/, name)) return 2;
  if (cat === 'soup') return /排骨|羊肉|乳鸽|罗宋汤|奶油蘑菇汤|腊八粥|银耳|陈皮/.test(name) ? 3 : 2;
  if (cat === 'dessert') return /冰淇淋|蛋挞|炸鲜奶|椰奶冻|龟苓膏/.test(name) ? 2 : 3;
  if (cat === 'breakfast') return /三明治|燕麦鸡蛋饼|蛋煎糍粑|苏格兰蛋|桂圆红枣粥/.test(name) ? 2 : 1;
  // 3 星：需要看火候
  return 3;
}

/* ------------------------------- 辣度估算 ------------------------------- */

const SPICY_3 = /麻辣|水煮(?!蛋|玉米)|辣子|香辣|小米辣|尖叫|麻婆|毛血旺|酸辣粉|变态辣/;
const SPICY_2 = /辣|尖椒|虎皮青椒|藤椒|剁椒|泡椒|冷吃兔|口水鸡|老干妈|螺蛳粉|雷椒|擂椒|辣炒|香锅|血浆鸭|湘祁/;
const SPICY_1 = /宫保|回锅|农家一碗香|小炒|孜然|黑椒|咖喱|干煸|干锅|酸菜|酸汤|泡菜|韩式|泰式|冬阴功/;

function estimateSpicy(name, cat) {
  if (SPICY_3.test(name)) return 3;
  if (SPICY_2.test(name)) return 2;
  if (SPICY_1.test(name)) return 1;
  return 0;
}

/* ------------------------------- 标签推导 ------------------------------- */

const BRAISE_RE = /红烧|炖|焖|煲|烤|卤|酱|蒸|肘子|扣肉|粉蒸|大盘鸡|水煮|糖醋|啤酒鸭|血浆鸭|辣子鸡|羊排|牛排|牛腩|猪蹄|排骨|海参|蟹|小龙虾|鱼头|鲤鱼|鳜鱼|鲈鱼|桂鱼|全翅|烤鸡|锅包肉|里脊|带把|商芝|荔枝肉|醉排骨|油焖|葱烧|剁椒|酸菜/;
const NOT_HARD_RE = /凉拌|鸡丝|口水鸡|皮蛋|拍黄瓜|沙拉|猪皮冻|炒蛋|蛋羹|鸡爪|小炒|回锅|肉丝|肉片|肉末|蚂蚁上树|麻婆豆腐|肉饼炖蛋|滑鸡|黄瓜炒肉|茭白炒肉|洋葱炒猪肉|青椒土豆炒肉|瘦肉土豆片|炒鸡肝|香干肉丝|宫保鸡丁|农家一碗香|煎饺|太阳蛋|水煮蛋|水煮玉米|凉皮|凉粉/;

function estimateTags(name, cat, { time, diff, spicy }) {
  const tags = new Set();

  if (time <= 15 && cat !== 'drink') tags.add('快手');

  // 下饭
  let rice = false;
  if (cat === 'meat_dish') {
    rice = !/牛排|煎烤羊排|意式烤鸡|凉拌鸡丝|口水鸡|猪皮冻|无骨鸡爪|烤鸡翅|甜辣烤全翅|椒盐排条|醉排骨/.test(name);
  } else if (cat === 'aquatic') {
    rice = /红烧|糖醋|水煮|烤鱼|肉蟹煲|咖喱|酱炖|油焖|小龙虾|葱烧|鳊鱼炖豆腐|肉蟹|水煮鱼/.test(name);
  } else if (cat === 'vegetable_dish') {
    rice = !/凉拌|白灼|清炒青菜|蚝油生菜|蒜蓉西兰花|蒜蓉空心菜|糖拌|清蒸南瓜|水油焖蔬菜|话梅煮毛豆|椒盐玉米|芹菜拌|菠菜炒鸡蛋?/.test(name) && !/凉拌|白灼|清炒|蚝油|蒜蓉|糖拌|清蒸|水油焖/.test(name);
    if (/西红柿炒鸡蛋|番茄炒蛋|鱼香茄子|红烧茄子|地三鲜|红烧冬瓜|干锅花菜|包菜炒鸡蛋粉丝|榄菜肉末四季豆|酸辣土豆丝|虎皮青椒|麻婆豆腐|家常日本豆腐|金针菇日本豆腐煲|茄子炖土豆|陕北熬豆角|素炒豆角|小炒藕丁/.test(name)) rice = true;
    if (/凉拌|糖拌|清蒸南瓜|水油焖|话梅煮毛豆/.test(name)) rice = false;
  } else if (cat === 'staple') {
    rice = !/基础牛奶面包|披萨饼皮|电饭煲蒸米饭|煮锅蒸米饭|醪糟小汤圆|芝麻烧饼|烙饼|馒头/.test(name);
  }
  if (rice) tags.add('下饭');

  // 硬菜
  if (['meat_dish', 'aquatic'].includes(cat) && BRAISE_RE.test(name) && !NOT_HARD_RE.test(name)) tags.add('硬菜');
  if (['meat_dish', 'aquatic'].includes(cat) && /红烧肉|肘子|扣肉|猪蹄|水煮|烤鱼|清蒸鲈鱼|清蒸鳜鱼|清蒸生蚝|红烧鱼|糖醋鲤鱼|肉蟹煲|小龙虾|香辣蟹|大盘鸡/.test(name)) tags.add('硬菜');

  // 清爽
  if (cat === 'vegetable_dish' && !/红烧|干锅|烤|拔丝|糖醋|炒鸡蛋/.test(name) && /凉拌|白灼|清炒|蒜蓉|蚝油|清蒸|水油焖|糖拌|上汤|油醋|话梅煮|芹菜拌|雷椒|皮蛋豆腐|菠菜|西兰花|菜心|生菜|空心菜|娃娃菜|油麦菜|冬瓜|莴笋|西葫芦|黄瓜/.test(name)) tags.add('清爽');
  if (cat === 'aquatic' && /清蒸|白灼|葱油|微波/.test(name)) tags.add('清爽');
  if (cat === 'breakfast' && /水煮|温泉|溏心|蒸水蛋|牛奶燕麦|水煮玉米|三明治|吐司|燕麦鸡蛋饼/.test(name)) tags.add('清爽');
  if (cat === 'staple' && /荞麦|凉皮|蕨根粉|凉粉/.test(name)) tags.add('清爽');
  if (cat === 'soup' && !/奶油|罗宋|羊肉|乳鸽|排骨|猪蹄|丸子/.test(name)) tags.add('清爽');
  if (cat === 'meat_dish' && /凉拌/.test(name)) { tags.add('清爽'); tags.add('轻食'); }

  // 香辣
  if (spicy >= 2) tags.add('香辣');

  // 暖胃
  if (cat === 'soup') tags.add('暖胃');
  if (/汤$|粥$|醪糟|酒酿/.test(name) && ['staple', 'drink', 'breakfast'].includes(cat)) tags.add('暖胃');

  // 甜口
  if (cat === 'dessert') tags.add('甜口');
  if (/拔丝|糖拌|咕噜|荔枝肉|可乐鸡翅|可乐炒饭|甜辣|蜂蜜|果酱|炼乳|草莓酱|蔗糖糖浆|草莓冰淇淋|奥利奥|芋头|雪媚娘|汤圆|醪糟|酒酿|南瓜|芝士蛋糕|蛋糕|饼干|司康|面包|蛋挞|冰淇淋|奶冻|龟苓膏|反沙/.test(name)) tags.add('甜口');
  if (cat === 'drink' && /奶茶|杨枝甘露|冰粉|冬瓜茶|耙耙柑|百香果|菠萝|海边落日|可乐桶|B52|莫吉托|金菲士|砂糖椰子|奇异果|草莓/.test(name)) tags.add('甜口');

  // 解馋
  if (['dessert', 'semi_finished'].includes(cat)) tags.add('解馋');
  if (/炸|烤|芝士|奶酪|奶油|培根|薯条|鸡翅|排骨|肘子|扣肉|红烧肉|猪蹄|水煮(?!蛋|玉米)|麻辣|香辣|辣子|小龙虾|肉蟹|螺蛳粉|方便面|泡面|手抓饼|披萨|蛋挞|锅包肉|糖醋|拔丝|香锅|辣炒|沸腾|口水鸡|烧烤|炸串|油泼/.test(name)) tags.add('解馋');
  if (tags.has('硬菜') && !/清蒸|白灼|葱油|汤/.test(name)) tags.add('解馋');

  // 轻食
  if (cat === 'vegetable_dish' && !/红烧|拔丝|地三鲜|干锅|烤茄子|茄子炖土豆|茄|油酥|炸|煎|包菜炒鸡蛋粉丝|榄菜肉末|鱼香/.test(name) && /凉拌|白灼|清炒|蒜蓉|蚝油|清蒸|水油焖|上汤|菠菜|西兰花|菜心|生菜|空心菜|娃娃菜|油麦菜|冬瓜|莴笋|西葫芦|木耳|金针菇|豆腐|西红柿|番茄|鸡蛋羹|蒸蛋/.test(name)) tags.add('轻食');
  if (cat === 'aquatic' && /清蒸|白灼|微波|葱油/.test(name)) tags.add('轻食');
  if (cat === 'soup' && /西红柿鸡蛋汤|番茄牛肉蛋花汤|黄瓜皮蛋汤|金针菇汤|勾芡香菇汤|紫菜蛋花汤|朱雀汤|米粥|小米粥|银耳莲子粥|皮蛋瘦肉粥|腊八粥/.test(name)) tags.add('轻食');
  if (cat === 'breakfast' && /水煮|温泉|溏心|蒸水蛋|牛奶燕麦|水煮玉米|三明治|燕麦鸡蛋饼/.test(name)) tags.add('轻食');
  if (cat === 'staple' && /荞麦/.test(name)) tags.add('轻食');

  return TAG_ORDER.filter((t) => tags.has(t));
}

/* ------------------------------- 用餐时段 ------------------------------- */

export function estimateSlots(name, cat, { time, tags }) {
  const slots = new Set();
  const isPorridge = cat === 'soup' && /粥/.test(name);

  // 早餐
  if (cat === 'breakfast') slots.add('breakfast');
  if (isPorridge) slots.add('breakfast');
  if (cat === 'staple' && /面包|饭团|烧饼|汤圆|烙饼/.test(name)) slots.add('breakfast');
  if (cat === 'drink' && /茶|咖啡|橙|柑|柠檬|醪糟|酒酿|奇异果|百香果|椰|杨枝甘露|牛奶/.test(name)) slots.add('breakfast');

  // 午餐 / 晚餐
  const mainCats = ['meat_dish', 'vegetable_dish', 'aquatic', 'staple', 'soup'];
  if (mainCats.includes(cat) || (cat === 'semi_finished' && !/蛋挞/.test(name))) {
    slots.add('lunch');
    slots.add('dinner');
  }
  if (cat === 'breakfast' && !/蛋糕/.test(name)) slots.add('lunch');

  // 下午茶 / 加餐
  if (['dessert', 'drink', 'semi_finished', 'breakfast'].includes(cat)) slots.add('snack');
  if (cat === 'vegetable_dish' && tags.includes('清爽')) slots.add('snack');

  // 夜宵
  const lateCats = ['dessert', 'drink', 'semi_finished'];
  if (lateCats.includes(cat)) slots.add('latenight');
  if (cat === 'staple' && /炒方便面|煮泡面|螺蛳粉|炒饭|炒河粉|炒年糕|炒馍|凉皮|蕨根粉|汤面|拌面|水饺|馄饨|汤圆|饭团|卤肉饭|盖饭|炒面/.test(name)) slots.add('latenight');
  if (cat === 'breakfast' && /煎饺|手抓饼|太阳蛋|空气炸锅面包片|蛋煎糍粑|三明治|蒸水蛋|鸡蛋羹/.test(name)) slots.add('latenight');
  if (['meat_dish', 'aquatic', 'vegetable_dish'].includes(cat) && time <= 35 && (tags.includes('解馋') || tags.includes('香辣') || /小龙虾|花甲|毛豆|烤|炸|卤|凉拌|香锅/.test(name))) slots.add('latenight');

  return ['breakfast', 'lunch', 'snack', 'dinner', 'latenight'].filter((s) => slots.has(s));
}

/** 是否适合「早餐」场景（与 slots 独立，用于筛选池） */
export function isBreakfastFriendly(name, cat, slots) {
  if (slots.includes('breakfast')) return true;
  return cat === 'breakfast' || (cat === 'soup' && /粥/.test(name));
}

export function buildMeta({ dirName, name }) {
  const cat = resolveCategory(dirName, name);
  const time = estimateTime(name, cat);
  const diff = estimateDiff(name, cat, time);
  const spicy = estimateSpicy(name, cat);
  const tags = estimateTags(name, cat, { time, diff, spicy });
  const slots = estimateSlots(name, cat, { time, tags });
  return { cat, time, diff, spicy, tags, slots };
}
