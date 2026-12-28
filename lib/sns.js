// lib/sns.js — Twilio production implementation
const twilio = require('twilio');
const env = require('./env');
const { normalizePhone } = require('./phone');

// Initialize the Twilio client with production credentials
const client = twilio(
  env.TWILIO_ACCOUNT_SID,
  env.TWILIO_AUTH_TOKEN
);

/**
 * Sends an SMS through Twilio.
 * Works for both International (no DLT) and Domestic (DLT) routing.
 *
 * For India, if you have completed DLT registration and want to use
 * your registered Sender ID, set TWILIO_MESSAGING_SERVICE_SID or
 * pass a registered sender in the `from` field.
 */
async function sendSms(phoneNumber, message) {
  const to = normalizePhone(phoneNumber); // always +91XXXXXXXXXX

  try {
    const messageParams = {
      body: message,
      to: to,
    };

    // Use a Messaging Service (recommended for production) if configured
    if (env.TWILIO_MESSAGING_SERVICE_SID) {
      messageParams.messagingServiceSid = env.TWILIO_MESSAGING_SERVICE_SID;
    } else {
      messageParams.from = env.TWILIO_PHONE_NUMBER;
    }

    const result = await client.messages.create(messageParams);

    console.log(`[Twilio] SMS accepted. SID=${result.sid} to=${to}`);
    return result;

  } catch (err) {
    console.error('[Twilio] Send failed', {
      code: err.code,
      message: err.message,
      status: err.status,
      to,
    });

    // Map common Twilio errors to clearer messages
    if (err.code === 21211) {
      throw new Error('Invalid recipient phone number.');
    }
    if (err.code === 21606) {
      throw new Error('Twilio sender is not SMS-capable.');
    }
    if (err.code === 21608) {
      throw new Error('Recipient number is not verified, or your Primary Compliance Profile is not approved.');
    }
    if (err.code === 21408) {
      throw new Error('International SMS permissions are not enabled for your account.');
    }
    if (err.code === 20003) {
      throw new Error('Twilio authentication failed. Check your Account SID and Auth Token.');
    }
    if (err.code === 30004) {
      throw new Error('Message blocked. For India, check DLT and DND compliance.');
    }

    throw err;
  }
}

module.exports = { sendSms };