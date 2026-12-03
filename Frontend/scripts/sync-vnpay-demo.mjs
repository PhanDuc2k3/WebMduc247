import fs from 'node:fs';
import ts from 'typescript';
for(const file of ['src/AppRouter.tsx','src/pages/Payment/VnpayDemo.tsx','src/pages/Payment/PaymentReturnV2.tsx','src/api/paymentV2Api.ts']){
  const out=ts.transpileModule(fs.readFileSync(file,'utf8'),{fileName:file,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  fs.writeFileSync(file.replace(/\.tsx?$/,'.js'),out);
}
