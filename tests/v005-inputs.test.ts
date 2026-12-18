import { it, expect } from 'vitest';
import { parseCsvRows, csvCell } from '../src/lib/csv';
import { loginTarget } from '../src/lib/security';

it('reads quoted CSV, BOM, Hindi, escaped quotes and leading zeros without coercion',()=>{
  expect(parseCsvRows('\ufeffName,Serial\r\n"राम, ""राम""\nLtd",001')).toEqual([{Name:'राम, "राम"\nLtd',Serial:'001'}]);
});
it.each(['A,A\n1,2','__proto__,x\n1,2','a,b\n"bad,1','x\n1,2','a\n"1"x','a\n'+ '1'.repeat(10000)])('rejects malformed or oversized rows',csv=>{
  expect(()=>parseCsvRows(csv)).toThrow();
});
it('protects spreadsheet exports even with leading spaces',()=>{
  expect(csvCell('  =1+1')).toBe('"\'  =1+1"');
});
it('restricts sign-in destinations to authenticated workspaces',()=>{
  expect(loginTarget('/user/vehicles/','customer')).toBe('/user/vehicles/');
  for (const path of ['/admin/','/user/../admin/','//example.org','/user/%2f%2fexample.org','/user/\\bad','/api/auth/'])
    expect(loginTarget(path,'customer')).toBe('');
  expect(loginTarget('/admin/owner/','partner')).toBe('');
  expect(loginTarget('/admin/owner/','reception')).toBe('');
  expect(loginTarget('/staff/testing/','technician')).toBe('/staff/testing/');
  expect(loginTarget('/partner/?stationId=a','partner',['a'])).toBe('/partner/?stationId=a');
  expect(loginTarget('/partner/?stationId=b','partner',['a'])).toBe('');
});
