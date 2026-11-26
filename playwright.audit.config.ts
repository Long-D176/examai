import {defineConfig} from '@playwright/test';
const database=process.env.DATABASE_URL;
if(!database || new URL(database).pathname!=='/examai_audit_test')throw new Error('Explicit examai_audit_test DATABASE_URL required');
export default defineConfig({testDir:'./tests/audit',testMatch:'full-flow.spec.ts',timeout:180000,retries:0,workers:1,outputDir:'./test-results/audit/playwright',reporter:[['line']],use:{baseURL:'http://127.0.0.1:5178',channel:process.env.PLAYWRIGHT_CHANNEL||'chrome',viewport:{width:1440,height:900},actionTimeout:10000,trace:'off',screenshot:'off',video:'off'}});
