const { SNSClient, PublishCommand } = require('@aws-sdk/client-sns');
const env = require('./env');

const config = { region: env.AWS_REGION };
if (env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) {
  config.credentials = {
    accessKeyId: env.AWS_ACCESS_KEY_ID,
    secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
  };
}
const sns = new SNSClient(config);

async function sendSms(phoneNumber, message) {
  const attrs = {
    'AWS.SNS.SMS.SMSType': { DataType: 'String', StringValue: 'Transactional' },
  };
  if (env.SNS_SENDER_ID) {
    attrs['AWS.SNS.SMS.SenderID'] = { DataType: 'String', StringValue: env.SNS_SENDER_ID };
  }
  return sns.send(new PublishCommand({
    PhoneNumber: phoneNumber,
    Message: message,
    MessageAttributes: attrs,
  }));
}
module.exports = { sendSms };