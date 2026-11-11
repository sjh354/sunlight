import {test} from 'node:test';
import assert from 'node:assert/strict';
import {OPS} from 'pdfjs-dist';
import {detectFigures} from '../src/pdfFigures.js';
import {figureSourceContext} from '../server/context.js';

test('figure regions use PDF drawing geometry and caption location',async()=>{
  const page={getOperatorList:async()=>({fnArray:[OPS.save,OPS.transform,OPS.paintImageXObject,OPS.restore],argsArray:[[],[200,0,0,100,50,450],['image'],[]]})};
  const viewport={transform:[1,0,0,-1,0,800],scale:1,width:600,height:800};
  const content={items:[{str:'Figure 1: Experimental results',transform:[12,0,0,12,50,420],width:180}]};
  const figures=await detectFigures(page,viewport,content);
  assert.equal(figures.length,1);assert.match(figures[0].caption,/Experimental results/);assert.ok(figures[0].x<=50&&figures[0].right>=250);
});

test('LaTeX context requires a matching caption and includes references',()=>{
  const tex=String.raw`\begin{figure}\includegraphics{chart}\caption{Experimental results on the benchmark}\label{fig:results}\end{figure}

See Figure \ref{fig:results} for details.`;
  const found=figureSourceContext(tex,'Figure 1: Experimental results on the benchmark');
  assert.match(found,/includegraphics/);assert.match(found,/See Figure/);
  assert.equal(figureSourceContext(tex,'Figure 2: Different geological measurements'), '');
});
