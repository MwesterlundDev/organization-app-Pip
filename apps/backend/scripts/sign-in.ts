import { signIn, tokenFile } from './google.js';

const email = await signIn();
console.log(`Signed in as ${email}.`);
console.log(
  `Tokens cached at ${tokenFile()} (readable only by you). Nothing was added to the repo.`,
);
