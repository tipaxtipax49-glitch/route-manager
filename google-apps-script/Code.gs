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
    const assigned=String(r[7] || '').trim();
    if(session.role!=='ADMIN' && assigned!==session.driverId && assigned!==session.username) continue;
    out.push({id:String(r[0]),latitude:Number(r[1])||0,longitude:Number(r[2])||0,customer:String(r[3]||''),phone:String(r[4]||''),address:String(r[5]||''),status:String(r[6]||'در انتظار'),driver:assigned,routeOrder:Number(r[8])||0,receivedAmount:Number(r[9])||0});
  }
  out.sort((a,b)=>(a.routeOrder||999999)-(b.routeOrder||999999));
  return out;
}

function updateStatus_(session,p) {
  const sh=sheet_(TAB.DESTINATIONS), rows=sh.getDataRange().getValues();
  for(let i=1;i<rows.length;i++){
    if(String(rows[i][0])!==String(p.id)) continue;
    const assigned=String(rows[i][7]||'').trim();
    if(session.role!=='ADMIN' && assigned!==session.driverId && assigned!==session.username)
      return json_({success:false,message:'این مقصد به حساب شما تخصیص داده نشده است.'});
    sh.getRange(i+1,7).setValue(String(p.status||'تحویل‌شده'));
    sh.getRange(i+1,10).setValue(Math.max(0,Number(p.receivedAmount)||0));
    return json_({success:true,message:'وضعیت مقصد ثبت شد.'});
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
  if(!p.latitude || !p.longitude) return json_({success:false,message:'برای بهینه‌سازی، ابتدا موقعیت GPS را فعال کنید.'});
  const sh=sheet_(TAB.DESTINATIONS), rows=sh.getDataRange().getValues(), items=[];
  for(let i=1;i<rows.length;i++){
    const r=rows[i], assigned=String(r[7]||'').trim();
    if(!r[0] || (session.role!=='ADMIN' && assigned!==session.driverId && assigned!==session.username)) continue;
    const lat=Number(r[1]),lng=Number(r[2]);
    if(lat && lng) items.push({row:i+1,id:String(r[0]),lat:lat,lng:lng});
  }
  if(!items.length) return json_({success:false,message:'مقصد مختصاتی برای این کاربر وجود ندارد.'});
  if(items.length>99) return json_({success:false,message:'در هر مسیر حداکثر ۹۹ مقصد قابل پردازش است.'});
  const coords=[Number(p.longitude)+','+Number(p.latitude)].concat(items.map(x=>x.lng+','+x.lat)).join(';');
  const url='https://router.project-osrm.org/trip/v1/driving/'+coords+'?roundtrip=false&source=first&destination=last&overview=full&geometries=geojson';
  const response=UrlFetchApp.fetch(url,{muteHttpExceptions:true});
  const data=JSON.parse(response.getContentText());
  if(data.code!=='Ok' || !data.trips || !data.trips.length) return json_({success:false,message:'سرویس مسیریابی در دسترس نیست؛ دوباره تلاش کنید.'});
  if(!data.waypoints || data.waypoints.length !== items.length+1) return json_({success:false,message:'پاسخ سرویس مسیریابی ناقص است.'});
  const ordered=data.waypoints.slice(1).map((w,i)=>({item:items[i],order:Number(w.waypoint_index)})).sort((a,b)=>a.order-b.order).map(x=>x.item);
  ordered.forEach((x,i)=>sh.getRange(x.row,9).setValue(i+1));
  const trip=data.trips[0], routeId='RT-'+Utilities.formatDate(new Date(),Session.getScriptTimeZone(),'yyyyMMdd-HHmmss');
  sheet_(TAB.ROUTES).appendRow([routeId,session.driverId,Number(p.latitude),Number(p.longitude),Math.round(trip.distance),Math.round(trip.duration/60),new Date()]);
  const refreshed=getDestinationsData_(session);
  return json_({success:true,message:'مسیر از موقعیت فعلی شما بهینه شد.',distance:trip.distance,duration:trip.duration,geometry:trip.geometry||null,destinations:refreshed});
}

function sheet_(name) {
  const ss=SpreadsheetApp.openById(SPREADSHEET_ID), sh=ss.getSheetByName(name);
  if(!sh) throw new Error('تب '+name+' در فایل پیدا نشد.');
  return sh;
}
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
