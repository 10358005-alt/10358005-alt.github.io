// LINE BOT Webhook（Google Apps Script）
// 使用前請在「專案設定 > 指令碼內容」新增：
// LINE_CHANNEL_ACCESS_TOKEN：LINE Messaging API Channel access token
// LINE_CHANNEL_SECRET：LINE Messaging API Channel secret（可選，用於驗證簽章）

const LINE_REPLY_URL = 'https://api.line.me/v2/bot/message/reply';

function doPost(e) {
  try {
    const body = e && e.postData ? e.postData.contents : '';

    // 如果設定了 Channel secret，就驗證 LINE 傳來的簽章。
    const secret = PropertiesService.getScriptProperties().getProperty('LINE_CHANNEL_SECRET');
    if (secret) {
      const signature = e.parameter && e.parameter['X-Line-Signature'];
      // GAS 會放在原始標頭的某些名稱中；同時支援常見取得方式。
      const headers = (e && e.headers) || {};
      const lineSignature = headers['X-Line-Signature'] || headers['x-line-signature'] || signature;

      if (!lineSignature || !verifyLineSignature(body, lineSignature, secret)) {
        return jsonResponse({ status: 'error', message: 'Invalid LINE signature' }, 401);
      }
    }

    if (!body) {
      return jsonResponse({ status: 'error', message: 'No request body' }, 400);
    }

    const webhook = JSON.parse(body);
    const events = webhook.events || [];

    events.forEach((event) => {
      // 只處理文字訊息。
      if (event.type === 'message' && event.message && event.message.type === 'text') {
        replyToLine(event.replyToken, '機器人讀到：' + event.message.text);
      }
    });

    return jsonResponse({ status: 'ok', receivedEvents: events.length });
  } catch (error) {
    console.error(error);
    return jsonResponse({ status: 'error', message: error.message }, 500);
  }
}

function replyToLine(replyToken, text) {
  const token = PropertiesService.getScriptProperties().getProperty('LINE_CHANNEL_ACCESS_TOKEN');
  if (!token) {
    throw new Error('請先設定 LINE_CHANNEL_ACCESS_TOKEN');
  }

  const payload = {
    replyToken: replyToken,
    messages: [{ type: 'text', text: text }]
  };

  const response = UrlFetchApp.fetch(LINE_REPLY_URL, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  const code = response.getResponseCode();
  if (code >= 300) {
    throw new Error('LINE API 回應失敗：' + code + ' ' + response.getContentText());
  }
}

function verifyLineSignature(body, signature, secret) {
  const bytes = Utilities.computeHmacSha256Signature(body, secret);
  const encoded = Utilities.base64Encode(bytes);
  return encoded === signature;
}

function jsonResponse(data, statusCode) {
  // Apps Script 的 TextOutput 不支援自訂 HTTP 狀態碼；使用訊息回傳狀態。
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return jsonResponse({
    status: 'ok',
    message: 'LINE BOT webhook 已啟動。請設定 Webhook URL 的 doPost endpoint。'
  });
}
