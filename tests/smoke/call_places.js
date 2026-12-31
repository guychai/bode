// Where an error of a call within an expression is reported: V8 goes to the place that it noted last, which depends on what makes code of its own.
const inner = ['f(nope())', 'nope()', 'f(f(nope()))'];
const forms = ['@', '1+@', 'x=@', '[@]', '[1,@]', '({a:@})', '!@', '-@', 'f(1)+@', 'x=[@]', 'return @', 'if(@);', 'o.x(@)', 'new f(@)', 'x=new f(@)', '{@}', 'var y=@', 'const z=1,y=@', 'f(1),@', 'x||@', 'x=x??@', 'typeof @', '(()=>@)()',
  '(function(){let g=f; return 1+g(nope())})()', 'let g=f;x=g(nope())', 'for(const q of @);', 'for(;@;);', 'throw @', 'f?.(@)', 'x=f?.(@)', '(f)(@)', '(0,f)(@)', 'class A{[@](){}}', 'class A{static x=@}', 'class A{static{1+@}}',
  'switch(@){}', 'switch(1){case @:}', 'x=f(1,@)', 'x=f(x,@)', '1+parseInt(@)', 'x=o[@]', 'x[@]=1', 'o.b=@', 'o.b+=@', 'x+=@', 'delete @', '({a=@}={})', '[x=@]=[]', 'var {a=@}={}', '((a=@)=>1)()', 'x=(1,@)', 'x?@:@', 'l:@',
  // templates
  '`${@}`', '`a${@}`', '`${1}${@}`', '`${@}b`', '1+`${@}`', 'x=`${@}`', '1+`a${@}`', 'x+`${@}`', '`${x}${@}`', '`${x.y}${@}`', '1+`${x.y}${@}`', '`a${x}${@}`', '`${1}a${@}`', '`${`a`}${@}`', 'x+x.y+`${@}`', 'f(1,`${@}`)', '[1,`${@}`]',
  'return `${@}`', 'var y=`${@}`', 'throw `${@}`', 'x=!`${@}`', 'f`${@}`', 'x=f`${@}`', '1+f`${@}`', 'f`a${1}${@}`', 'x=o.x`${@}`',
  // what is known before
  '1?@:1', '0?1:@', 'true?@:1', 'null?1:@', '"a"?@:1', '!0?@:1', '(1)?@:1', 'x=1?@:1', '1+(1?@:1)', '1&&@', '0||@', 'null??@', 'undefined??@', 'x=1&&@', '1&&1&&@', '1&&x&&@', '-1&&@', '!x||@', '1n&&@', '/a/&&@', '[]&&@', '1?1?@:1:1',
  '!!1?@:1', '~1?@:1', 'return 1?@:1', 'let y=1?@:1', 'x=[-1,@]', 'x=-1+@', 'x=[-x,@]',
  // spreads
  '({...@})', 'x={...@}', 'x={a:1,...@}', 'x={...@,a:1}', '1+{...@}', 'x={...{},...@}', 'x={a,...@}', '[...@]', 'x=[...@]', '[1,...@]', 'x=[...[],...@]', '1+[...@]', 'x=[[...@]]', 'x={a:[...@]}', 'x={["a"]:@}', 'x={[x]:1,...@}',
  'return [...@]', 'return {...@}', 'var y=[...@]', 'throw [...@]', 'f(...@)', 'x=f(...@)', 'x=f(1,...@)', 'x=f(...[],...@)', 'f(...[1],@)', '1+f(...x,@)', 'f(1,...[1],2,@)', '1+o.x(...@)', 'x=o.x(...[1],@)', 'x=new f(...@)', 'x=new f(...[1],@)',
  'x=parseInt(...[1],@)', 'x=f?.(...[1],@)'];
for (const form of forms) {
  const places = inner.map((i) => {
    try {
      new Function('f', 'o', 'x', form.replaceAll('@', i))(function h() { return h; }, { x() { return 1; } }, [1]);
      return 'fine';
    } catch (err) {
      const place = /<anonymous>:(\d+):(\d+)/.exec(err.stack);
      return `${err.name === 'ReferenceError' ? '' : `${err.name} `}${place === null ? '?' : `${place[1] - 2}:${place[2]}`}`;
    }
  });
  console.log(form, ...places);
}
