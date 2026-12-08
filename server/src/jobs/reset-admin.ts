import mongoose from 'mongoose';
import argon2 from 'argon2';
import {TOTP,Secret} from 'otpauth';
import {env} from '../config/env.ts';
import {User,ensureIndexes} from '../models/index.ts';
import {seal} from '../security/crypto.ts';

const email = 'info@frozex.online';
const tempPassword = 'FrozexAdmin2026!@#$';

await mongoose.connect(env.MONGODB_URI, { dbName: env.CRM_DB_NAME });
await ensureIndexes();

try {
  const secret = new Secret({ size: 20 });
  const hashedPassword = await argon2.hash(tempPassword, { type: argon2.argon2id });
  const sealedMfa = seal(secret.base32, env.DATA_ENCRYPTION_KEY);

  let u = await User.findOne({ email });
  if (u) {
    u.password = hashedPassword;
    u.mfaSecret = sealedMfa;
    u.lastTotp = 0;
    u.sessionVersion = (u.sessionVersion || 0) + 1;
    u.active = true;
    u.role = 'super_admin';
    await u.save();
    console.log('SUCCESS: Admin account updated successfully!');
  } else {
    u = await User.create({
      email,
      name: 'Administrator',
      role: 'super_admin',
      password: hashedPassword,
      mfaSecret: sealedMfa,
      active: true,
      lastTotp: 0,
      sessionVersion: 1
    });
    console.log('SUCCESS: Admin account created successfully!');
  }

  const totp = new TOTP({
    issuer: 'FROZEX CRM',
    label: email,
    secret,
    digits: 6,
    period: 30
  });

  console.log('\n==================================================');
  console.log('ADMIN LOGIN CREDENTIALS:');
  console.log('Email:                 ', email);
  console.log('Temporary Password:    ', tempPassword);
  console.log('Authenticator Secret:  ', secret.base32);
  console.log('Current OTP Code:      ', totp.generate());
  console.log('TOTP Enrollment URI:   ', totp.toString());
  console.log('==================================================\n');
} finally {
  await mongoose.disconnect();
}
