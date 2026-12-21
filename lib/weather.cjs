// wttr.in JSON 解析（纯函数，便于测试）。不编造数据：缺字段即报错。
'use strict';

const DESC_ZH = {
  'sunny': '晴', 'clear': '晴', 'partly cloudy': '多云', 'cloudy': '阴', 'overcast': '阴',
  'mist': '薄雾', 'fog': '雾', 'freezing fog': '冻雾', 'patchy rain possible': '可能有零星小雨',
  'patchy rain nearby': '附近有零星小雨', 'patchy light rain with thunder': '零星小雨伴雷',
  'moderate rain at times': '间歇中雨', 'moderate rain': '中雨', 'heavy rain at times': '间歇大雨',
  'heavy rain': '大雨', 'patchy light drizzle': '零星小毛毛雨', 'light drizzle': '小毛毛雨',
  'patchy light snow': '零星小雪', 'light snow': '小雪', 'moderate snow': '中雪', 'heavy snow': '大雪',
  'patchy sleet possible': '可能有零星雨夹雪', 'light sleet': '小雨夹雪',
  'thundery outbreaks possible': '可能有雷雨',
  'moderate or heavy rain with thunder': '中到大雨伴雷', 'light rain shower': '小阵雨',
  'moderate or heavy rain shower': '中到大阵雨', 'torrential rain shower': '暴雨阵雨',
  'light snow showers': '小阵雪', 'moderate or heavy snow showers': '中到大阵雪',
  'blowing snow': '风吹雪', 'ice pellets': '冰粒', 'light ice pellets': '小冰粒',
  'smoky haze': '烟霾', 'haze': '霾', 'smoke': '烟霾', 'dust': '浮尘', 'sand': '沙尘'
};

// wttr.in weatherCode（WWO 码）→ 中文，官方码表全集
const CODE_ZH = {
  '113': '晴', '116': '多云', '119': '阴', '122': '阴', '143': '薄雾', '149': '烟霾',
  '176': '局部地区可能有小雨', '179': '局部地区可能有小雪', '182': '局部地区可能有雨夹雪',
  '185': '局部地区可能有冻毛毛雨', '200': '局部地区可能有雷雨', '227': '风吹雪',
  '230': '暴风雪', '248': '雾', '260': '冻雾', '263': '零星小毛毛雨', '266': '小毛毛雨',
  '281': '冻毛毛雨', '284': '强冻毛毛雨', '293': '局部小雨', '296': '小雨', '299': '中雨',
  '302': '大雨', '305': '局部大雨', '308': '大雨', '311': '轻冻雨', '314': '中到强冻雨',
  '317': '小雨夹雪', '320': '中到大雨夹雪', '323': '局部小雪', '326': '小雪', '329': '局部中雪',
  '332': '中雪', '335': '局部大雪', '338': '大雪', '350': '冰粒', '353': '小阵雨',
  '356': '中到大阵雨', '359': '暴雨', '362': '小阵性雨夹雪', '365': '中到大阵性雨夹雪',
  '368': '小阵雪', '371': '中到大阵雪', '374': '小阵性冰粒', '377': '中到大阵性冰粒',
  '386': '局部阵雨伴雷', '389': '中到大雨伴雷', '392': '局部阵雪伴雷', '395': '中到大雪伴雷'
};
function zhDesc(en) {
  const k = String(en).trim().toLowerCase();
  return DESC_ZH[k] || String(en).trim();
}

/** 降雨类天气码（WWO）：命中即视为「有雨」，用于下雨递伞。 */
const RAIN_CODES = new Set([
  '176', '182', '185', '200', '263', '266', '281', '284', '293', '296', '299',
  '302', '305', '308', '311', '314', '317', '320', '353', '356', '359',
  '362', '365', '386', '389'
]);

/** 描述里出现这些词也算有雨（码表缺失时兜底） */
const RAIN_WORDS = ['rain', 'drizzle', 'shower', 'thunder', 'sleet'];

/**
 * 判断一天是否下雨。
 * @param {object} day wttr.in weather[i] 条目（含 hourly 数组）
 * @param {number} chanceThreshold 降雨概率阈值（%），任一小时达到且确有降水量即算有雨
 * @returns {{rainy:boolean,maxChance:number,maxPrecip:number,code:string|null,desc:string|null,descZh:string|null}}
 */
function dayRain(day, chanceThreshold) {
  const thr = Number(chanceThreshold) || 50;
  const hourly = (day && Array.isArray(day.hourly)) ? day.hourly : [];
  let maxChance = 0, maxPrecip = 0, hitCode = null, hitDesc = null;
  for (const h of hourly) {
    const chance = Number(h.chanceofrain);
    const precip = Number(h.precipMM);
    const code = h.weatherCode !== undefined ? String(h.weatherCode).trim() : '';
    const desc = (h.weatherDesc && h.weatherDesc[0] && String(h.weatherDesc[0].value).trim()) || '';
    if (Number.isFinite(chance) && chance > maxChance) maxChance = chance;
    if (Number.isFinite(precip) && precip > maxPrecip) maxPrecip = precip;
    const byCode = RAIN_CODES.has(code);
    const byWord = RAIN_WORDS.some(w => desc.toLowerCase().includes(w));
    const byChance = Number.isFinite(chance) && chance >= thr && Number.isFinite(precip) && precip > 0;
    if ((byCode || byWord || byChance) && !hitCode && !hitDesc) {
      hitCode = code || null;
      hitDesc = desc || null;
    }
  }
  const hit = hitCode || hitDesc;
  let descZh = null;
  if (hitCode && CODE_ZH[hitCode]) descZh = CODE_ZH[hitCode];
  else if (hitDesc) descZh = zhDesc(hitDesc);
  return {
    rainy: !!hit,
    maxChance: Number.isFinite(maxChance) ? maxChance : 0,
    maxPrecip: Math.round((Number.isFinite(maxPrecip) ? maxPrecip : 0) * 10) / 10,
    code: hitCode,
    desc: hitDesc,
    descZh
  };
}

/** 一天的概况天气（取中午那一档，没有就取中间一档），返回中文描述或 null */
function dayDesc(d) {
  const hs = Array.isArray(d && d.hourly) ? d.hourly : [];
  if (!hs.length) return null;
  const h = hs.find(x => String(x.time) === '1200') || hs[Math.floor(hs.length / 2)];
  const code = h.weatherCode !== undefined ? String(h.weatherCode).trim() : '';
  if (code && CODE_ZH[code]) return CODE_ZH[code];
  const en = (h.weatherDesc && h.weatherDesc[0] && String(h.weatherDesc[0].value).trim()) || '';
  return en ? zhDesc(en) : null;
}

/**
 * 解析 wttr.in ?format=j1 的逐日预报。
 * weather[0]=今天，weather[1]=明天（按服务返回的当地日期顺序）。
 * @returns {{days:[{date,minC,maxC,rain}]}} 缺 weather 数组 → throw（不编造）
 */
function parseForecast(json, chanceThreshold) {
  if (!json || !Array.isArray(json.weather) || !json.weather.length) {
    throw new Error('weather-parse-failed: 缺少 weather 预报表');
  }
  return {
    days: json.weather.slice(0, 3).map(d => ({
      date: d.date || null,
      minC: Number(d.mintempC),
      maxC: Number(d.maxtempC),
      descZh: dayDesc(d),
      rain: dayRain(d, chanceThreshold)
    }))
  };
}

/**
 * 解析 wttr.in ?format=j1 的 JSON。
 * nowIso：观测时间缺失时的兜底（请求时刻，明确标记 observedFallback）。
 * 返回 {city, tempC, feelsLikeC, humidity, windKmph, desc, descZh, observedAt, observedFallback}
 * 任何关键缺失 → throw Error('weather-parse-failed: <原因>')
 */
function parseWttr(json, city, nowIso) {
  if (!json || typeof json !== 'object') throw new Error('weather-parse-failed: 响应不是 JSON 对象');
  const cc = json.current_condition && json.current_condition[0];
  if (!cc) throw new Error('weather-parse-failed: 缺少 current_condition');
  const need = ['temp_C', 'FeelsLikeC', 'humidity', 'windspeedKmph'];
  for (const k of need) {
    if (cc[k] === undefined || cc[k] === null || cc[k] === '') throw new Error('weather-parse-failed: 缺少字段 ' + k);
  }
  const desc = cc.weatherDesc && cc.weatherDesc[0] && cc.weatherDesc[0].value;
  if (!desc) throw new Error('weather-parse-failed: 缺少天气描述');
  let observed = cc.localObsDateTime || null;
  if (typeof observed === 'string' && !observed.trim()) observed = null; // 实测可能返回空字符串
  let observedFallback = false;
  if (!observed) { observed = nowIso || new Date().toISOString(); observedFallback = true; }
  let area = city;
  const na = json.nearest_area && json.nearest_area[0];
  if (na && na.areaName && na.areaName[0] && na.areaName[0].value) area = na.areaName[0].value;
  // 中文描述：优先 weatherCode 官方码表，其次英文描述词表，都查不到才保留英文原文（不编造）
  const code = cc.weatherCode !== undefined ? String(cc.weatherCode).trim() : '';
  let descZh = CODE_ZH[code];
  if (!descZh) descZh = zhDesc(desc);
  return {
    city: area,
    cityQuery: city || null,   // 用户输入的中文城市名（面板优先显示）
    tempC: Number(cc.temp_C),
    feelsLikeC: Number(cc.FeelsLikeC),
    humidity: Number(cc.humidity),
    windKmph: Number(cc.windspeedKmph),
    desc: String(desc).trim(),
    descZh,
    weatherCode: code || null,
    observedAt: observed,
    observedFallback
  };
}

module.exports = { parseWttr, parseForecast, dayRain, dayDesc, zhDesc, RAIN_CODES, RAIN_WORDS };
