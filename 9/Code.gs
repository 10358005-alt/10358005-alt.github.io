const ADMIN_EMAIL = '10358005@gm.ptivs.tn.edu.tw';
const TIME_ZONE = 'Asia/Taipei';
const BOOKING_SHEET_PROPERTY = 'BOOKING_SPREADSHEET_ID';
const BOOKING_SHEET_NAME = '預約紀錄';
const BOOKING_WINDOW_WEEKS = 12;

const BOOKING_PERIODS = {
  h09: { label: '09:00', start: '09:00' },
  h10: { label: '10:00', start: '10:00' },
  h11: { label: '11:00', start: '11:00' },
  h12: { label: '12:00', start: '12:00' },
  h13: { label: '13:00', start: '13:00' },
  h14: { label: '14:00', start: '14:00' },
  h15: { label: '15:00', start: '15:00' },
  h16: { label: '16:00', start: '16:00' },
  h17: { label: '17:00', start: '17:00' },
  h18: { label: '18:00', start: '18:00' },
  h19: { label: '19:00', start: '19:00' },
  h20: { label: '20:00', start: '20:00' }
};

function doGet() {
  return HtmlService.createHtmlOutput(
    '<!doctype html><meta charset="utf-8"><p>快閃店預約服務已啟用。請使用前端 index.htm 進行預約。</p>'
  );
}

function doPost(e) {
  const parameters = e && e.parameter ? e.parameter : {};
  const requestId = String(parameters.requestId || '');
  let response;

  try {
    if (!requestId || requestId.length > 100) {
      throw new Error('請重新整理頁面後再試一次。');
    }

    if (parameters.action === 'availability') {
      response = { ok: true, data: getAvailability_(parameters.weekStart) };
    } else if (parameters.action === 'reserve') {
      response = { ok: true, data: createReservation_(parameters) };
    } else {
      throw new Error('不支援的服務操作。');
    }
  } catch (error) {
    console.error(error);
    response = {
      ok: false,
      message: error && error.message ? error.message : '服務發生錯誤，請稍後再試。'
    };
  }

  return createPostResponse_(requestId, response);
}

function setupBookingSystem() {
  const spreadsheet = getBookingSpreadsheet_();
  MailApp.getRemainingDailyQuota();
  console.log('預約試算表已準備完成：' + spreadsheet.getUrl());
  return spreadsheet.getUrl();
}

function getAvailability_(requestedWeekStart) {
  const today = Utilities.formatDate(new Date(), TIME_ZONE, 'yyyy-MM-dd');
  const currentWeekStart = getMonday_(today);
  const maximumWeekStart = addDays_(currentWeekStart, (BOOKING_WINDOW_WEEKS - 1) * 7);
  const weekStart = requestedWeekStart ? String(requestedWeekStart) : currentWeekStart;

  if (!isIsoDate_(weekStart) || getMonday_(weekStart) !== weekStart) {
    throw new Error('週次資料無效，請重新載入頁面。');
  }
  if (weekStart < currentWeekStart || weekStart > maximumWeekStart) {
    throw new Error('這個週次不在可預約期間，請重新選擇。');
  }

  const endDate = addDays_(weekStart, 6);
  const bookings = getBookedKeys_(weekStart, endDate);
  const now = new Date();
  const slots = [];

  for (let offset = 0; offset < 7; offset += 1) {
    const date = addDays_(weekStart, offset);
    Object.keys(BOOKING_PERIODS).forEach((periodId) => {
      const period = BOOKING_PERIODS[periodId];
      const start = Utilities.parseDate(date + ' ' + period.start, TIME_ZONE, 'yyyy-MM-dd HH:mm');
      const expired = start.getTime() <= now.getTime();
      const key = date + '|' + periodId;
      slots.push({
        date: date,
        period: periodId,
        status: expired ? 'expired' : bookings[key] ? 'booked' : 'available'
      });
    });
  }

  return {
    weekStart: weekStart,
    currentWeekStart: currentWeekStart,
    minimumWeekStart: currentWeekStart,
    maximumWeekStart: maximumWeekStart,
    slots: slots
  };
}

function createReservation_(parameters) {
  const customer = validateCustomer_({
    name: parameters.name,
    phone: parameters.phone,
    email: parameters.email
  });
  const date = String(parameters.date || '');
  const periodId = String(parameters.period || '');

  if (!isIsoDate_(date) || !Object.prototype.hasOwnProperty.call(BOOKING_PERIODS, periodId)) {
    throw new Error('預約日期或時段無效，請重新選擇。');
  }

  const weekStart = getMonday_(date);
  const currentWeekStart = getMonday_(Utilities.formatDate(new Date(), TIME_ZONE, 'yyyy-MM-dd'));
  const lastBookableWeekStart = addDays_(currentWeekStart, (BOOKING_WINDOW_WEEKS - 1) * 7);
  const start = Utilities.parseDate(date + ' ' + BOOKING_PERIODS[periodId].start, TIME_ZONE, 'yyyy-MM-dd HH:mm');
  if (weekStart < currentWeekStart || weekStart > lastBookableWeekStart || start.getTime() <= Date.now()) {
    throw new Error('這個時段已過期或不在可預約期間，請重新選擇。');
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    throw new Error('目前預約人數較多，請稍後再試。');
  }

  let reservation;
  try {
    const sheet = getBookingSheet_();
    const key = date + '|' + periodId;
    if (getBookedKeys_(date, date)[key]) {
      throw new Error('這個時段剛被其他人預約，請重新選擇。');
    }

    const bookingId = Utilities.getUuid().slice(0, 8).toUpperCase();
    const period = BOOKING_PERIODS[periodId];
    const createdAt = Utilities.formatDate(new Date(), TIME_ZONE, 'yyyy-MM-dd HH:mm:ss');
    sheet.appendRow([
      bookingId,
      createdAt,
      date,
      period.label,
      sheetSafeText_(customer.name),
      sheetSafeText_(customer.phone),
      sheetSafeText_(customer.email)
    ]);
    SpreadsheetApp.flush();
    reservation = {
      bookingId: bookingId,
      date: date,
      periodLabel: period.label,
      time: period.start
    };
  } finally {
    lock.releaseLock();
  }

  let notificationSent = true;
  try {
    MailApp.sendEmail({
      to: ADMIN_EMAIL,
      subject: '快閃店新預約｜' + reservation.date + ' ' + reservation.periodLabel,
      body: [
        '收到一筆新的快閃店預約。',
        '',
        '預約編號：' + reservation.bookingId,
        '姓名：' + customer.name,
        '電話：' + customer.phone,
        'Email：' + customer.email,
        '日期：' + reservation.date,
        '時段：' + reservation.periodLabel + '（' + reservation.time + ' 起）'
      ].join('\n')
    });
  } catch (error) {
    console.error('預約已儲存，但管理者 Email 通知寄送失敗：' + error);
    notificationSent = false;
  }

  return {
    bookingId: reservation.bookingId,
    notificationSent: notificationSent
  };
}

function validateCustomer_(input) {
  const clean = function (value) {
    return String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  };
  const name = clean(input.name);
  const phone = clean(input.phone);
  const email = clean(input.email);

  if (!name || name.length > 80) throw new Error('請輸入有效姓名（最多 80 個字元）。');
  if (!phone || phone.length > 30 || !/[0-9]/.test(phone)) throw new Error('請輸入有效電話號碼。');
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('請輸入有效的 Email 地址。');
  }
  return { name: name, phone: phone, email: email };
}

function sheetSafeText_(value) {
  return /^[=+\-@]/.test(value) ? "'" + value : value;
}

function getBookedKeys_(startDate, endDate) {
  const sheet = getBookingSheet_();
  const lastRow = sheet.getLastRow();
  const booked = {};
  if (lastRow < 2) return booked;

  const rows = sheet.getRange(2, 3, lastRow - 1, 2).getValues();
  rows.forEach(function (row) {
    const date = row[0] instanceof Date
      ? Utilities.formatDate(row[0], TIME_ZONE, 'yyyy-MM-dd')
      : String(row[0]);
    const periodLabel = row[1];
    const periodId = Object.keys(BOOKING_PERIODS).find(function (id) {
      return BOOKING_PERIODS[id].label === periodLabel;
    });
    if (date >= startDate && date <= endDate && periodId) booked[date + '|' + periodId] = true;
  });
  return booked;
}

function getBookingSpreadsheet_() {
  const properties = PropertiesService.getScriptProperties();
  const spreadsheetId = properties.getProperty(BOOKING_SHEET_PROPERTY);
  if (spreadsheetId) {
    try {
      return SpreadsheetApp.openById(spreadsheetId);
    } catch (error) {
      console.error('無法開啟已設定的預約試算表：' + error);
      throw new Error('無法開啟預約試算表，請管理者檢查試算表權限與設定。');
    }
  }

  const spreadsheet = SpreadsheetApp.create('快閃店預約紀錄');
  properties.setProperty(BOOKING_SHEET_PROPERTY, spreadsheet.getId());
  const sheet = spreadsheet.getSheets()[0];
  sheet.setName(BOOKING_SHEET_NAME);
  sheet.appendRow(['預約編號', '建立時間', '日期', '時段', '姓名', '電話', 'Email']);
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, 7).setFontWeight('bold');
  return spreadsheet;
}

function getBookingSheet_() {
  const spreadsheet = getBookingSpreadsheet_();
  let sheet = spreadsheet.getSheetByName(BOOKING_SHEET_NAME);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(BOOKING_SHEET_NAME);
    sheet.appendRow(['預約編號', '建立時間', '日期', '時段', '姓名', '電話', 'Email']);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, 7).setFontWeight('bold');
  }
  return sheet;
}

function getMonday_(isoDate) {
  const date = new Date(isoDate + 'T00:00:00Z');
  const day = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - day);
  return date.toISOString().slice(0, 10);
}

function addDays_(isoDate, days) {
  const date = new Date(isoDate + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function isIsoDate_(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function createPostResponse_(requestId, response) {
  const message = JSON.stringify({
    requestId: requestId,
    ok: response.ok,
    data: response.data,
    message: response.message
  }).replace(/[<>&\u2028\u2029]/g, function (character) {
    return '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0');
  });
  const html = '<!doctype html><meta charset="utf-8"><script>window.top.postMessage(' +
    message +
    ', "*");</script>';
  return HtmlService.createHtmlOutput(html)
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
