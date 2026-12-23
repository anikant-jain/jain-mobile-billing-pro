import { scanImei } from './scanner.js';
import { validImei } from './imei.js';

const primary = document.querySelector('#primary');
const output = document.querySelector('#output');
primary.oninput = () => {
  output.textContent = primary.value ? (validImei(primary.value) ? 'Valid IMEI checksum.' : 'Enter all 15 digits and check the number.') : '';
};
document.querySelector('#scan').onclick = async () => {
  const result = await scanImei();
  if (!result) return;
  primary.value = result.imei1 || result.imei2;
  output.textContent = [result.imei1 && 'IMEI 1 verified · ' + result.imei1,
    result.imei2 && 'IMEI 2 verified · ' + result.imei2].filter(Boolean).join('\n');
};
