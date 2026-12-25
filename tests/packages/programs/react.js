const R=require('react'),D=require('react-dom/server');const C=R.createContext('d');function App({n}){const[s]=R.useState(()=>n*2);const id=R.useId();const c=R.useContext(C);return R.createElement('ul',{className:'k',style:{color:'red',fontSize:12}},id,c,Array.from({length:n},(_,i)=>R.createElement('li',{key:i},s+i,' & <')))}
console.log(D.renderToString(R.createElement(C.Provider,{value:'ctx'},R.createElement(App,{n:3}))));
const{Writable}=require('stream');let o='';const L=R.lazy(()=>new Promise(r=>setTimeout(()=>r({default:()=>R.createElement('b',null,'lazy')}),5)));
const p=D.renderToPipeableStream(R.createElement('div',null,R.createElement(R.Suspense,{fallback:'w'},R.createElement(L))),{onAllReady(){p.pipe(new Writable({write(c,e,k){o+=c;k()},final(k){console.log(o);k()}}))}});
