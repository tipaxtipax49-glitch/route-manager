const SPREADSHEET_ID = '1eFBah6v5dDoqBRa_zZk4aa0FaQdOyfobHEQWmPwt4AM';
const TAB = { DRIVERS:'Drivers', DESTINATIONS:'Destinations', ROUTES:'Routes' };
const TOKEN_TTL = 21600;

function doGet() {
  return json_({success:true, app:'TIPAX SMART ROUTE API', message:'API is running'});
}

function doPost(e) {
  try {
    const p = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const action = String(p.action || '');
    if (action === 'login') return login_(p);
    const session = getSession_(p.token);
    if (!session) return json_({success:false,message:'نشست معتبر نیست؛ دوباره وارد شوید.'});
    if (action === 'listDestinations') return listDestinations_(session);
    if (action === 'updateStatus') return updateStatus_(session,p);
    if (action === 'assignDestination') return assignDestination_(session,p);
    if (action === 'optimizeRoute') return optimizeRoute_(session,p);
    return json_({success:false,message:'درخواست ناشناخته است.'});
  } catch (err) {
    return json_({success:false,message:String(err && err.message || err)});
  }
}

function login_(p) {
  const username = String(p.username || '').trim().toLowerCase();
  const password = String(p.password || '');
  if (!username || !password) return json_({success:false,message:'نام کاربری و رمز عبور را وارد کنید.'});
  const sh = sheet_(TAB.DRIVERS);
  const rows = sh.getDataRange().getValues();
  for (let i=1;i<rows.length;i++) {
    const r=rows[i];
    if (String(r[2] || '').trim().toLowerCase() !== username) continue;
    if (String(r[5]).toUpperCase() === 'FALSE' || String(r[5]).toUpperCase() === 'غیرفعال') break;
    if (String(r[3] || '') !== password) break;
    const user = {driverId:String(r[0] || ''),fullName:String(r[1] || r[2]),username:String(r[2]),role:String(r[4] || 'DRIVER').toUpperCase()};
    const token = Utilities.getUuid().replace(/-/g,'') + Utilities.getUuid().replace(/-/g,'');
    CacheService.getScriptCache().put('session_'+token,JSON.stringify(user),TOKEN_TTL);
    return json_({success:true,token:token,user:user});
  }
  return json_({success:false,message:'نام کاربری یا رمز عبور اشتباه است یا حساب غیرفعال است.'});
}

function getSession_(token) {
  if (!token) return null;
  const raw=CacheService.getScriptCache().get('session_'+String(token));
  if (!raw) return null;
  try { return JSON.parse(raw); } catch(e) { return null; }
}

function listDestinations_(session) {
  return json_({success:true,destinations:getDestinationsData_(session)});
}
function getDestinationsData_(session) {
  const sh=sheet_(TAB.DESTINATIONS), rows=sh.getDataRange().getValues(), out=[];
  for(let i=1;i<rows.length;i++){
    const r=rows[i];
    if(!r[0]) continue;
    const assigned=String(r[7]||'').trim();
    if(session.role!=='ADMIN' && assigned!==session.driverId && assigned!==session.username) continue;
    out.push({
      id:String(r[0]),
      latitude:Number(r[1])||0,
      longitude:Number(r[2])||0,
      customer:String(r[3]||''),
      phone:String(r[4]||''),
      address:String(r[5]||''),
      status:String(r[6]||'در انتظار'),
      driver:assigned,
      routeOrder:Number(r[8])||0,
      receivedAmount:Number(r[9])||0,
      barcode:String(r[10]||r[0]||'')
    });
  }
  out.sort((a,b)=>(a.routeOrder||999999)-(b.routeOrder||999999));
  return out;
}

function updateStatus_(session,p) {
  const sh=sheet_(TAB.DESTINATIONS), rows=sh.getDataRange().getValues();
  const status=String(p.status||'').trim();
  if(!['تحویل‌شده','برگشت‌خورده'].includes(status))
    return json_({success:false,message:'وضعیت انتخاب‌شده معتبر نیست.'});
  for(let i=1;i<rows.length;i++){
    if(String(rows[i][0])!==String(p.id)) continue;
    const assigned=String(rows[i][7]||'').trim();
    if(session.role!=='ADMIN' && assigned!==session.driverId && assigned!==session.username)
      return json_({success:false,message:'این مقصد به حساب شما تخصیص داده نشده است.'});
    // مبلغ ستون J فقط از قبل توسط دفتر ثبت می‌شود و راننده اجازه تغییر آن را ندارد.
    sh.getRange(i+1,7).setValue(status);
    return json_({success:true,message:'وضعیت مرسوله ثبت شد.'});
  }
  return json_({success:false,message:'مقصد پیدا نشد.'});
}

function assignDestination_(session,p) {
  if(session.role!=='ADMIN') return json_({success:false,message:'فقط مدیر اجازه تخصیص مقصد دارد.'});
  const driverId=String(p.driverId||'').trim();
  if(!driverId) return json_({success:false,message:'شناسه راننده را وارد کنید.'});
  const ds=sheet_(TAB.DRIVERS).getDataRange().getValues();
  const valid=ds.slice(1).some(r=>String(r[0]).trim()===driverId && String(r[4]).toUpperCase()==='DRIVER' && String(r[5]).toUpperCase()!=='FALSE');
  if(!valid) return json_({success:false,message:'شناسه راننده فعال پیدا نشد.'});
  const sh=sheet_(TAB.DESTINATIONS), rows=sh.getDataRange().getValues();
  for(let i=1;i<rows.length;i++){
    if(String(rows[i][0])===String(p.id)){sh.getRange(i+1,8).setValue(driverId);return json_({success:true,message:'مقصد به راننده تخصیص داده شد.'});}
  }
  return json_({success:false,message:'مقصد پیدا نشد.'});
}

function optimizeRoute_(session,p) {
  const latitude=Number(p.latitude), longitude=Number(p.longitude);
  if(!Number.isFinite(latitude)||!Number.isFinite(longitude)||latitude < -90||latitude > 90||longitude < -180||longitude > 180)
    return json_({success:false,message:'موقعیت GPS معتبر نیست.'});

  const sh=sheet_(TAB.DESTINATIONS), rows=sh.getDataRange().getValues(), pending=[];
  for(let i=1;i<rows.length;i++){
    const r=rows[i], assigned=String(r[7]||'').trim(), status=String(r[6]||'').trim();
    if(!r[0] || (session.role!=='ADMIN' && assigned!==session.driverId && assigned!==session.username)) continue;
    if(status==='تحویل‌شده'||status==='تحویل شده'||status==='برگشت‌خورده'||status==='برگشت خورده') continue;
    const lat=Number(r[1]),lng=Number(r[2]);
    if(Number.isFinite(lat)&&Number.isFinite(lng)&&lat!==0&&lng!==0)
      pending.push({row:i+1,id:String(r[0]),lat,lng});
  }
  if(!pending.length) return json_({success:false,message:'مقصد مختصاتیِ در انتظار برای این راننده وجود ندارد.'});
  if(pending.length>99) return json_({success:false,message:'در هر مسیر حداکثر ۹۹ مقصد قابل پردازش است.'});

  // نزدیک‌ترین همسایه: از GPS راننده شروع می‌کنیم و هر بار نزدیک‌ترین مقصدِ باقی‌مانده را انتخاب می‌کنیم.
  const ordered=[];
  let current={lat:latitude,lng:longitude};
  const remaining=pending.slice();
  while(remaining.length){
    let bestIndex=0, bestDistance=Infinity;
    for(let i=0;i<remaining.length;i++){
      const d=distanceMeters_(current.lat,current.lng,remaining[i].lat,remaining[i].lng);
      if(d<bestDistance){bestDistance=d;bestIndex=i;}
    }
    const next=remaining.splice(bestIndex,1)[0];
    ordered.push(next);
    current=next;
  }

  ordered.forEach((item,index)=>sh.getRange(item.row,9).setValue(index+1));
  // مسیر خیابانیِ ترتیب محاسبه‌شده را از OSRM می‌گیریم؛ در صورت قطع OSRM شماره‌گذاری همچنان ذخیره می‌شود.
  const coordinates=[longitude+','+latitude].concat(ordered.map(x=>x.lng+','+x.lat)).join(';');
  let geometry=null, distance=0, duration=0;
  try{
    const url='https://router.project-osrm.org/route/v1/driving/'+coordinates+'?overview=full&geometries=geojson&steps=false';
    const response=UrlFetchApp.fetch(url,{muteHttpExceptions:true});
    const data=JSON.parse(response.getContentText());
    if(response.getResponseCode()===200&&data.code==='Ok'&&data.routes&&data.routes.length){
      geometry=data.routes[0].geometry||null;
      distance=Number(data.routes[0].distance)||0;
      duration=Number(data.routes[0].duration)||0;
    }
  }catch(err){}

  const routeId='RT-'+Utilities.formatDate(new Date(),Session.getScriptTimeZone(),'yyyyMMdd-HHmmss');
  sheet_(TAB.ROUTES).appendRow([routeId,session.driverId,latitude,longitude,Math.round(distance),Math.round(duration/60),new Date()]);
  return json_({
    success:true,
    message:geometry?'مقصدها از نزدیک‌ترین به دورترین مرتب شدند.':'ترتیب نزدیک‌ترین مقصدها ثبت شد؛ مسیر خیابانی فعلاً دریافت نشد.',
    distance:distance,
    duration:duration,
    geometry:geometry,
    destinations:getDestinationsData_(session)
  });
}

function distanceMeters_(lat1,lon1,lat2,lon2){
  const rad=Math.PI/180, dLat=(lat2-lat1)*rad, dLon=(lon2-lon1)*rad;
  const a=Math.sin(dLat/2)**2+Math.cos(lat1*rad)*Math.cos(lat2*rad)*Math.sin(dLon/2)**2;
  return 6371000*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));
}

function sheet_(name) {
  const ss=SpreadsheetApp.openById(SPREADSHEET_ID), sh=ss.getSheetByName(name);
  if(!sh) throw new Error('تب '+name+' در فایل پیدا نشد.');
  return sh;
}
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
