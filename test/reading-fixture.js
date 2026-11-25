export function readingPdf(){
 const text=(s,y,size=11)=>`BT /F1 ${size} Tf 60 ${y} Td (${s}) Tj ET\n`;
 const streams=[text('Abstract',740,14)+text('This abstract presents a new model with reliable experimental evidence.',710)+text('1 Introduction',660,14)+text('The first paragraph describes the research problem in considerable detail.',630)+text('Another paragraph provides the context and supporting evidence for our method.',590),text('1.1 Details',740,13)+text('These details explain how the method handles the difficult cases correctly.',710)+text('2 Results',650,14)+text('The model reaches 93.5 percent accuracy in the experiment [7].',620)+text('References',550,14)+text('This reference is excluded from translation and explanation requests.',520)];
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>'];
 for(let i=0;i<streams.length;i++)objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents ${4+i*2} 0 R >>`,`<< /Length ${Buffer.byteLength(streams[i])} >>\nstream\n${streams[i]}\nendstream`);
 objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');let pdf='%PDF-1.4\n';const offsets=[];
 objects.forEach((o,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${o}\nendobj\n`});const at=Buffer.byteLength(pdf);
 pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`;return Buffer.from(pdf);
}
