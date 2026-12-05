import React, {useState,useRef,useEffect} from 'react';
import {it,expect,vi,afterEach} from 'vitest';
import {render,renderHook,screen,fireEvent,act,cleanup,within} from '@testing-library/react';
import {useAnimeActions} from '../hooks/useAnimeActions.js';
import {useDragDrop} from '../hooks/useDragDrop.js';
import AnimeDetailModal from '../components/modals/AnimeDetailModal.jsx';
vi.mock('../services/anilistService.js',()=>({fetchAnilistRelations:vi.fn(async()=>[]),fetchStreamingEpisodes:vi.fn(async()=>({}))}));
const days=['Lunes','Martes','Miércoles','Jueves','Viernes','Sábado','Domingo'];
const a={id:900001,title:'QA Anime',episodes:12,currentEp:11,userRating:2,genres:[],watchLink:'https://example.com/old',synopsis:'Una historia de aventuras y amistad en la ciudad.'};
const b={...a,id:900002,title:'QA Serie',currentEp:2};
const blank=()=>Object.fromEntries(days.map(d=>[d,[]]));
function useHarness(initial=[a,b]) {
 const [schedule,setSchedule]=useState({...blank(),Lunes:initial});
 const [watchedList,setWatchedList]=useState([]);
 const [watchLater,setWatchLater]=useState([]);
 const [customLists,setCustomLists]=useState([{id:'qa',name:'Favoritos',emoji:'⭐',items:[]}]);
 const undo=useRef(null);
 const useValueRef=v=>{const r=useRef(v);useEffect(()=>{r.current=v;},[v]);return r;};
 const actions=useAnimeActions({setSchedule,scheduleRef:useValueRef(schedule),setWatchedList,watchedListRef:useValueRef(watchedList),setWatchLater,watchLaterRef:useValueRef(watchLater),setCustomLists,customListsRef:useValueRef(customLists),showToast:(_,fn)=>{undo.current=fn;},setShowDayPicker:()=>{},setShowSearch:()=>{},setSearchQuery:()=>{},setSearchResults:()=>{}});
 return {...actions,schedule,setSchedule,watchedList,watchLater,customLists,undo};
}
const modalProps=()=>({showAnimeDetail:{...a,_day:'Lunes'},setShowAnimeDetail:vi.fn(),airingData:{},updateEpisode:vi.fn(),updateUserRating:vi.fn(),updateAnimeLink:vi.fn(),markAsFinished:vi.fn(),dropAnime:vi.fn(),deleteAnime:vi.fn(),setShowMoveDayPicker:vi.fn()});
afterEach(async()=>{await act(async()=>{});cleanup();vi.useRealTimers();vi.restoreAllMocks();});
it('decrement stops at zero and unknown totals can advance',()=>{
 const {result}=renderHook(()=>useHarness([{...a,currentEp:0,episodes:0}]));
 act(()=>result.current.updateEpisode(a.id,-1)); expect(result.current.schedule.Lunes[0].currentEp).toBe(0);
 act(()=>result.current.updateEpisode(a.id,5)); expect(result.current.schedule.Lunes[0].currentEp).toBe(5);
});
it('known total should cap +5 at 12 rather than persist 16',()=>{
 const {result}=renderHook(useHarness);
 act(()=>result.current.updateEpisode(a.id,5));
 expect(result.current.schedule.Lunes[0].currentEp).toBe(12);
});
it.each(['markAsFinished','dropAnime','deleteAnime'])('undo %s must preserve later progress on another card',(action)=>{
 const {result}=renderHook(useHarness);
 act(()=>result.current[action]({...a,_day:'Lunes'},'Lunes'));
 act(()=>result.current.updateEpisode(b.id,1));
 act(()=>result.current.undo.current());
 expect(result.current.schedule.Lunes.find(x=>x.id===b.id).currentEp).toBe(3);
});
it.each(['markAsFinished','dropAnime'])('%s retains latest episode, rating and link',(action)=>{
 const {result}=renderHook(useHarness);
 act(()=>{result.current.updateEpisode(a.id,1);result.current.updateUserRating(a.id,4);result.current.updateAnimeLink(a.id,'https://example.com/new');});
 act(()=>result.current[action]({...a,_day:'Lunes'},'Lunes'));
 expect(result.current.schedule.Lunes).toEqual([b]);
 expect(result.current.watchedList[0]).toMatchObject({currentEp:12,userRating:4,watchLink:'https://example.com/new',finished:action==='markAsFinished'});
 act(()=>result.current.undo.current());expect(result.current.schedule.Lunes[0].currentEp).toBe(12);expect(result.current.watchedList).toHaveLength(0);
});
it('moving retains edits and does not duplicate destination card',()=>{
 const {result}=renderHook(useHarness);
 act(()=>result.current.updateUserRating(a.id,5));
 act(()=>result.current.moveAnimeToDay(a,'Lunes','Martes'));
 expect(result.current.schedule.Lunes).toEqual([b]);expect(result.current.schedule.Martes[0].userRating).toBe(5);
});
it('list toggle preserves current edits and never removes schedule card',()=>{
 const {result}=renderHook(useHarness);
 act(()=>result.current.updateEpisode(a.id,1));
 act(()=>result.current.addToCustomList('qa',a));
 expect(result.current.customLists[0].items[0].currentEp).toBe(12);
 act(()=>result.current.removeFromCustomList('qa',a.id));
 expect(result.current.customLists[0].items).toHaveLength(0);expect(result.current.schedule.Lunes).toHaveLength(2);
});
it('Maraton timer should start on activation, not opening detail',()=>{
 vi.useFakeTimers();vi.setSystemTime(new Date('2026-09-06T12:00:00Z'));
 render(<AnimeDetailModal {...modalProps()}/>);
 act(()=>vi.advanceTimersByTime(600000));
 fireEvent.click(screen.getByRole('button',{name:'🔥 Maratón'}));
 fireEvent.click(screen.getByRole('button',{name:'+1 ep',exact:true}));
 expect(screen.getByText(/min$/).textContent).toBe('⏱ 0 min');
});
it('Maraton session count should include normal + and - controls',()=>{
 render(<AnimeDetailModal {...modalProps()} showAnimeDetail={{...a,_day:'Lunes',currentEp:2}}/>);
 fireEvent.click(screen.getByRole('button',{name:'🔥 Maratón'}));
 fireEvent.click(screen.getByRole('button',{name:'+1 ep',exact:true}));
 fireEvent.click(screen.getByRole('button',{name:/^✓ Vi el episodio/}));
 expect(screen.getByText(/esta sesión/).textContent).toContain('2 eps');
 fireEvent.click(screen.getByRole('button',{name:'Episodio anterior',exact:true}));
 expect(screen.getByText(/esta sesión/).textContent).toContain('1 ep');
});
it('reject invalid manual URL instead of persisting an unusable link',()=>{
 const p=modalProps();render(<AnimeDetailModal {...p}/>);
 fireEvent.click(screen.getByRole('button',{name:'✏️ Editar'}));
 fireEvent.change(screen.getByPlaceholderText('Pegá una URL...'),{target:{value:'not a link'}});
 fireEvent.click(screen.getByRole('button',{name:'Guardar'}));
 expect(p.updateAnimeLink).not.toHaveBeenCalled();
});
it('rating toggles on/off and valid URL is passed unchanged',()=>{
 const p=modalProps();const {container}=render(<AnimeDetailModal {...p}/>);
 fireEvent.click(container.querySelectorAll('.star')[3]);expect(p.updateUserRating).toHaveBeenLastCalledWith(a.id,4);
 fireEvent.click(container.querySelectorAll('.star')[3]);expect(p.updateUserRating).toHaveBeenLastCalledWith(a.id,0);
 fireEvent.click(screen.getByRole('button',{name:'✏️ Editar'}));
 fireEvent.change(screen.getByPlaceholderText('Pegá una URL...'),{target:{value:'https://example.com/series?share=1'}});
 fireEvent.click(screen.getByRole('button',{name:'Guardar'}));
 expect(p.updateAnimeLink).toHaveBeenLastCalledWith(a.id,'https://example.com/series?share=1');
});
it('repeated touch drag must not inherit previous destination',()=>{
 vi.useFakeTimers();
 const {result}=renderHook(()=>{const [s,ss]=useState({...blank(),Lunes:[a,b]});return {s,...useDragDrop(s,ss,days)};});
 const start={touches:[{clientX:50,clientY:50}]};
 act(()=>result.current.handleTouchStart(start,a,'Lunes'));
 act(()=>vi.advanceTimersByTime(401));
 const row=document.createElement('section');row.className='day-row';row.innerHTML='<span class="day-name">Martes</span>';
 Object.defineProperty(document,'elementFromPoint',{configurable:true,value:()=>row});
 act(()=>result.current.handleTouchMove({touches:[{clientX:80,clientY:150}],preventDefault:()=>{}}));
 act(()=>result.current.handleTouchEnd());
 act(()=>vi.advanceTimersByTime(1));
 act(()=>result.current.handleTouchStart(start,b,'Lunes'));
 act(()=>vi.advanceTimersByTime(401));
 act(()=>result.current.handleTouchEnd());
 expect(result.current.s.Lunes.map(x=>x.id)).toContain(b.id);
});
it('moving first card immediately after second must not move it after third',()=>{
 vi.useFakeTimers();
 const c={...b,id:900003};
 const {result}=renderHook(()=>{const [s,ss]=useState({...blank(),Lunes:[a,b,c]});return {s,...useDragDrop(s,ss,days)};});
 act(()=>result.current.handleDragStart({dataTransfer:{setData:()=>{}}},a,'Lunes'));
 act(()=>result.current.handleDragOverCard({preventDefault:()=>{},stopPropagation:()=>{},dataTransfer:{},clientX:190,currentTarget:{getBoundingClientRect:()=>({left:100,width:100})}},'Lunes',1));
 act(()=>result.current.handleDrop({preventDefault:()=>{}},'Lunes'));
 expect(result.current.s.Lunes.map(x=>x.id)).toEqual([b.id,a.id,c.id]);
});

it('touch insertion uses the original index when a paused card is hidden', () => {
 vi.useFakeTimers();
 const paused = { ...b, id: 900003, paused: true };
 const {result}=renderHook(()=>{const [s,ss]=useState({...blank(),Lunes:[a],Martes:[paused,b]});return {s,...useDragDrop(s,ss,days)};});
 const row=document.createElement('section');row.className='day-row';
 row.innerHTML=`<span class="day-name">Martes</span><div class="anime-card" data-anime-id="${b.id}"></div>`;
 row.querySelector('.anime-card').getBoundingClientRect=()=>({left:100,width:100,bottom:300});
 Object.defineProperty(document,'elementFromPoint',{configurable:true,value:()=>row});
 act(()=>result.current.handleTouchStart({touches:[{clientX:50,clientY:50}]},a,'Lunes'));
 act(()=>vi.advanceTimersByTime(401));
 act(()=>result.current.handleTouchMove({touches:[{clientX:120,clientY:150}],preventDefault:()=>{} }));
 act(()=>result.current.handleTouchEnd());
 expect(result.current.s.Martes.map(x=>x.id)).toEqual([paused.id,a.id,b.id]);
 expect(result.current.s.Martes[0].paused).toBe(true);
});

it('undo preserves new cards and the moved position of another card', () => {
 const {result}=renderHook(useHarness);
 act(()=>result.current.deleteAnime({...a,_day:'Lunes'}));
 act(()=>result.current.moveAnimeToDay(b,'Lunes','Martes'));
 act(()=>result.current.addToSchedule({...b,id:900003,title:'New card'},'Lunes'));
 act(()=>result.current.undo.current());
 expect(result.current.schedule.Martes).toEqual([b]);
 expect(result.current.schedule.Lunes.map(x=>x.id)).toEqual([a.id,900003]);
});
it('undo removing a list item preserves later changes in that list', () => {
 const {result}=renderHook(useHarness);
 act(()=>result.current.addToCustomList('qa',a));
 act(()=>result.current.removeFromCustomList('qa',a.id));
 act(()=>result.current.addToCustomList('qa',b));
 act(()=>result.current.undo.current());
 expect(result.current.customLists[0].items.map(x=>x.id)).toEqual([a.id,b.id]);
});
it('Maraton caps a batch, counts only applied episodes, and allows correction', () => {
 const p=modalProps();render(<AnimeDetailModal {...p}/>);
 fireEvent.click(screen.getByRole('button',{name:'🔥 Maratón'}));
 fireEvent.click(screen.getByRole('button',{name:'+5 eps'}));
 expect(screen.getByRole('textbox',{name:'Episodio actual',exact:true})).toHaveValue('12');
 expect(screen.getByText(/esta sesión/)).toHaveTextContent('1 ep esta sesión');
 expect(screen.getByRole('button',{name:'✓ Al día'})).toBeDisabled();
 expect(screen.getByRole('button',{name:'+5 eps'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Episodio anterior',exact:true}));
 expect(screen.getByRole('button',{name:'✓ Vi el episodio 12'})).toBeEnabled();
 expect(screen.getByText(/esta sesión/)).toHaveTextContent('0 eps esta sesión');
});
it('Maraton pauses its clock while disabled and resumes accumulated active time', () => {
 vi.useFakeTimers();vi.setSystemTime(new Date('2026-09-06T12:00:00Z'));
 render(<AnimeDetailModal {...modalProps()}/>);
 const toggle=screen.getByRole('button',{name:'🔥 Maratón'});
 fireEvent.click(toggle);
 act(()=>vi.advanceTimersByTime(120000));
 fireEvent.click(toggle);
 act(()=>vi.advanceTimersByTime(600000));
 fireEvent.click(toggle);
 expect(screen.getByText(/min$/)).toHaveTextContent('⏱ 2 min');
 act(()=>vi.advanceTimersByTime(60000));
 expect(screen.getByText(/min$/)).toHaveTextContent('⏱ 3 min');
});
it('invalid links show an error, keep editing, and can be corrected', () => {
 const p=modalProps();render(<AnimeDetailModal {...p}/>);
 fireEvent.click(screen.getByRole('button',{name:'✏️ Editar'}));
 const input=screen.getByRole('textbox',{name:'Enlace para ver'});
 fireEvent.change(input,{target:{value:'javascript:alert(1)'}});
 fireEvent.click(screen.getByRole('button',{name:'Guardar'}));
 expect(screen.getByRole('alert')).toHaveTextContent('enlace válido');
 expect(p.updateAnimeLink).not.toHaveBeenCalled();
 fireEvent.change(input,{target:{value:'  https://example.com/show?share=1  '}});
 fireEvent.keyDown(input,{key:'Enter'});
 expect(p.updateAnimeLink).toHaveBeenCalledWith(a.id,'https://example.com/show?share=1');
 expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
it('cancelling a touch drag removes its ghost without moving the card', () => {
 vi.useFakeTimers();
 const {result,unmount}=renderHook(()=>{const [s,ss]=useState({...blank(),Lunes:[a]});return {s,...useDragDrop(s,ss,days)};});
 act(()=>result.current.handleTouchStart({touches:[{clientX:50,clientY:50}]},a,'Lunes'));
 act(()=>vi.advanceTimersByTime(401));
 expect(document.querySelector('.touch-drag-ghost')).not.toBeNull();
 act(()=>result.current.handleTouchCancel());
 expect(document.querySelector('.touch-drag-ghost')).toBeNull();
 expect(result.current.s.Lunes).toEqual([a]);
 unmount();
 act(()=>vi.runOnlyPendingTimers());
 expect(document.querySelector('.touch-drag-ghost')).toBeNull();
});

it('absolute episode updates keep all saved copies and season progress in sync', () => {
 const {result}=renderHook(useHarness);
 act(()=>result.current.addToCustomList('qa',a));
 act(()=>result.current.setAnimeSeason(a.id,2));
 act(()=>result.current.setEpisodeNumber(a.id,5));
 expect(result.current.schedule.Lunes[0]).toMatchObject({currentSeason:2,currentEp:5,seasonProgress:{1:{currentEp:11},2:{currentEp:5}}});
 expect(result.current.customLists[0].items[0]).toMatchObject({currentSeason:2,currentEp:5});
 act(()=>result.current.setAnimeSeason(a.id,1));
 expect(result.current.schedule.Lunes[0].currentEp).toBe(11);
 act(()=>result.current.setAnimeSeason(a.id,2));
 expect(result.current.schedule.Lunes[0].currentEp).toBe(5);
});
it('changing season totals never discards recorded episodes', () => {
 const {result}=renderHook(useHarness);
 act(()=>result.current.setAnimeSeason(a.id,1,5));
 expect(result.current.schedule.Lunes[0]).toMatchObject({currentEp:11,episodes:12});
 act(()=>result.current.setAnimeSeason(a.id,1,24));
 expect(result.current.schedule.Lunes[0]).toMatchObject({currentEp:11,episodes:24});
});
it('pausing and resuming preserve the day, episode and selected season', () => {
 const {result}=renderHook(useHarness);
 act(()=>result.current.setAnimeSeason(a.id,2));
 act(()=>result.current.setEpisodeNumber(a.id,5));
 act(()=>result.current.setAnimePaused(a.id,true));
 expect(result.current.schedule.Lunes[0]).toMatchObject({paused:true,currentSeason:2,currentEp:5});
 act(()=>result.current.setAnimePaused(a.id,false));
 expect(result.current.schedule.Lunes[0]).toMatchObject({paused:false,currentSeason:2,currentEp:5});
});
it('direct episode input saves on Enter, rejects invalid values, and supports zero', () => {
 const save=vi.fn();render(<AnimeDetailModal {...modalProps()} setEpisodeNumber={save}/>);
 const input=screen.getByRole('textbox',{name:'Episodio actual',exact:true});
 fireEvent.change(input,{target:{value:'8'}});fireEvent.keyDown(input,{key:'Enter'});
 expect(save).toHaveBeenLastCalledWith(a.id,8);
 fireEvent.change(input,{target:{value:'20'}});fireEvent.blur(input);
 expect(screen.getByRole('alert')).toHaveTextContent('entre 0 y 12');
 expect(save).toHaveBeenCalledTimes(1);
 fireEvent.change(input,{target:{value:'0'}});fireEvent.blur(input);
 expect(save).toHaveBeenLastCalledWith(a.id,0);
 expect(screen.getByRole('button',{name:'Episodio anterior',exact:true})).toBeDisabled();
});
it('direct episode entry also counts the actual change during Maraton', () => {
 render(<AnimeDetailModal {...modalProps()} showAnimeDetail={{...a,_day:'Lunes',currentEp:2}} setEpisodeNumber={vi.fn()}/>);
 fireEvent.click(screen.getByRole('button',{name:'🔥 Maratón'}));
 fireEvent.change(screen.getByRole('textbox',{name:'Episodio actual',exact:true}),{target:{value:'5'}});
 fireEvent.keyDown(screen.getByRole('textbox',{name:'Episodio actual',exact:true}),{key:'Enter'});
 expect(screen.getByText(/esta sesión/)).toHaveTextContent('3 eps');
});
it('progress and viewing controls appear before the synopsis', () => {
 const {container}=render(<AnimeDetailModal {...modalProps()}/>);
 const primary=container.querySelector('.detail-primary');
 const synopsis=container.querySelector('.detail-synopsis');
 expect(primary.compareDocumentPosition(synopsis) & 4).toBe(4);
 expect(primary.querySelector('input[aria-label="Episodio actual"]')).not.toBeNull();
 expect(container.querySelector('.detail-more-actions')).toBeNull();
 expect(screen.getByRole('button',{name:'✓ Finalizar'})).toBeVisible();
 expect(screen.getByRole('button',{name:'↔ Mover día'})).toBeVisible();
 expect(screen.getByRole('button',{name:'✗ Dropear'})).toBeVisible();
});

it.each([
 ['✓ Finalizar', 'markAsFinished'],
 ['✗ Dropear', 'dropAnime'],
 ['↔ Mover día', 'setShowMoveDayPicker'],
])('visible action %s keeps its existing handler', (name, handler) => {
 const p=modalProps(); render(<AnimeDetailModal {...p}/>);
 const button=screen.getByRole('button',{name});
 expect(button.closest('details')).toBeNull();
 fireEvent.click(button);
 expect(p.setShowAnimeDetail).toHaveBeenCalledWith(null);
 expect(p[handler]).toHaveBeenCalledWith(...(handler==='setShowMoveDayPicker' ? [{anime:p.showAnimeDetail,fromDay:'Lunes'}] : [p.showAnimeDetail,'Lunes']));
});
it('keeps removing an item separate from everyday actions', () => {
 const p=modalProps();render(<AnimeDetailModal {...p}/>);
 const remove=screen.getByRole('button',{name:'🗑 Eliminar'});
 expect(remove.closest('[role="group"]')).toHaveAttribute('aria-label','Quitar de esta colección');
 expect(remove.closest('details')).toBeNull();
 fireEvent.click(remove);expect(p.deleteAnime).toHaveBeenCalledWith(p.showAnimeDetail);
});
it('expands long synopsis without losing text and restores the compact preview', () => {
 const synopsis='Una historia de aventuras y amistad en la ciudad. '.repeat(20);
 render(<AnimeDetailModal {...modalProps()} showAnimeDetail={{...a,_day:'Lunes',synopsis}}/>);
 expect(screen.queryByText(synopsis.trim())).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Leer sinopsis completa'}));
 expect(screen.getByRole('button',{name:'Leer menos'})).toHaveAttribute('aria-expanded','true');
 expect(document.getElementById('detail-synopsis-text').textContent).toBe(synopsis);
 fireEvent.click(screen.getByRole('button',{name:'Leer menos'}));
 expect(document.getElementById('detail-synopsis-text').textContent.length).toBeLessThan(325);
});
it('shows one primary watch destination while preserving distinct alternative URLs', () => {
 const watchLink='https://www.crunchyroll.com/series/original';
 const alternative='https://www.crunchyroll.com/watch/episode';
 render(<AnimeDetailModal {...modalProps()} showAnimeDetail={{...a,_day:'Lunes',watchLink,streamingLinks:[{site:'Crunchyroll',url:watchLink},{site:'Crunchyroll doblado',url:alternative,language:'Español'},{site:'Duplicate',url:alternative}]}}/>);
 expect(document.querySelectorAll(`a[href="${watchLink}"]`)).toHaveLength(1);
 expect(document.querySelectorAll(`a[href="${alternative}"]`)).toHaveLength(1);
 expect(screen.getByRole('link',{name:'▶ Ver en Crunchyroll'})).toHaveAttribute('href',watchLink);
 const disclosure=screen.getByText('Otros enlaces de Crunchyroll');
 expect(disclosure.closest('details')).not.toHaveAttribute('open');
 expect(disclosure.closest('details').querySelector('a')).toHaveAttribute('href',alternative);
});
it('retains the full long title behind a disclosure and shows the original title as a subtitle', () => {
 const title='Un título muy largo que no entra en una sola línea '.repeat(4);
 const {container}=render(<AnimeDetailModal {...modalProps()} showAnimeDetail={{...a,title,titleJp:'原題'}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Ver título completo'}));
 expect(container.querySelector('h2')).not.toHaveClass('detail-title-compact');
 expect(container.querySelector('h2').textContent).toBe(title);
 expect(container.querySelector('p.detail-original-title')).toHaveTextContent('原題');
 expect(container.querySelector('details.detail-original-title')).toBeNull();
});

// ---- Rediseño del detalle: avance, acciones y "Dónde ver" ----
it('shows progress as a bar with what is left, and names the episode the button marks', () => {
 const p=modalProps();
 render(<AnimeDetailModal {...p} showAnimeDetail={{...a,_day:'Lunes',currentEp:3,episodes:12}}/>);
 const bar=screen.getByRole('progressbar',{name:'Progreso de episodios'});
 expect(bar).toHaveAttribute('aria-valuenow','3');
 expect(bar).toHaveAttribute('aria-valuemax','12');
 expect(screen.getByText('25% · faltan 9')).toBeInTheDocument();
 expect(screen.getByText('de 12')).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'✓ Vi el episodio 4'}));
 expect(p.updateEpisode).toHaveBeenCalledWith(a.id,1);
 expect(screen.getByRole('button',{name:'✓ Vi el episodio 5'})).toBeInTheDocument();
 expect(screen.getByText('33% · faltan 8')).toBeInTheDocument();
});
it('a finished series says so and has nothing left to mark', () => {
 render(<AnimeDetailModal {...modalProps()} showAnimeDetail={{...a,_day:'Lunes',currentEp:12,episodes:12}}/>);
 expect(screen.getByRole('button',{name:'✓ Al día'})).toBeDisabled();
 expect(screen.getByText('Viste los 12 episodios')).toBeInTheDocument();
});
it('without a known total there is no bar, only the next episode to mark', () => {
 render(<AnimeDetailModal {...modalProps()} showAnimeDetail={{...a,_day:'Lunes',currentEp:40,episodes:0}}/>);
 expect(screen.queryByRole('progressbar')).toBeNull();
 expect(screen.getByRole('button',{name:'✓ Vi el episodio 41'})).toBeEnabled();
});
it('ranks the actions: Finalizar first and full width, Dropear last and apart', () => {
 const {container}=render(<AnimeDetailModal {...modalProps()}/>);
 const buttons=[...container.querySelectorAll('.detail-secondary-row > button')].map((b)=>b.textContent);
 expect(buttons[0]).toBe('✓ Finalizar');
 expect(buttons[buttons.length-1]).toBe('✗ Dropear');
 expect(screen.getByRole('button',{name:'✓ Finalizar'})).toHaveClass('detail-action-primary');
 expect(screen.getByRole('button',{name:'✗ Dropear'})).toHaveClass('detail-action-danger');
 expect(container.querySelectorAll('.detail-action-primary')).toHaveLength(1);
});
it('has a single "Dónde ver" section holding the main link and the other options', () => {
 const watchLink='https://www.crunchyroll.com/series/original';
 const {container}=render(<AnimeDetailModal {...modalProps()} showAnimeDetail={{...a,_day:'Lunes',watchLink,trailerUrl:'https://www.youtube.com/watch?v=abc',streamingLinks:[{site:'Crunchyroll',url:watchLink},{site:'Netflix',url:'https://www.netflix.com/title/1'}]}}/>);
 expect(screen.getAllByRole('heading',{name:/Dónde ver/})).toHaveLength(1);
 const section=container.querySelector('.detail-watch-section');
 expect(section.querySelector('a.platform-btn.watch')).toHaveAttribute('href',watchLink);
 expect([...section.querySelectorAll('.streaming-chip')].some((chip)=>chip.textContent.includes('Netflix'))).toBe(true);
 expect(container.querySelector('.detail-primary').contains(section)).toBe(true);
 // El trailer no es "dónde ver": va junto a la sinopsis.
 const trailer=screen.getByRole('link',{name:'🎬 Ver trailer'});
 expect(section.contains(trailer)).toBe(false);
 expect(container.querySelector('.detail-synopsis').contains(trailer)).toBe(true);
});

// ---- Detalle: próximo episodio arriba, "Más opciones" y nota al finalizar ----
const airingSoon={episode:12,airingAt:1794000000,hasAired:false,isToday:false,isTomorrow:false};
it('shows the next episode in the header, once, for scheduled and discovery items alike', () => {
 const {container,unmount}=render(<AnimeDetailModal {...modalProps()} airingData={{[a.id]:airingSoon}}/>);
 expect(container.querySelectorAll('.detail-next-ep')).toHaveLength(1);
 expect(container.querySelector('.detail-header .detail-next-ep')).toHaveTextContent(/Próximo episodio \(Ep\. 12\)/);
 unmount();
 const discovery=render(<AnimeDetailModal {...modalProps()} showAnimeDetail={{...a,_isDirectory:true}} airingData={{[a.id]:{...airingSoon,hasAired:true}}} addToWatchLater={vi.fn()} markAsWatched={vi.fn()} setShowDayPicker={vi.fn()}/>);
 expect(discovery.container.querySelectorAll('.detail-next-ep')).toHaveLength(1);
 expect(discovery.container.querySelector('.detail-header .detail-next-ep')).toHaveTextContent('Ep. 12: ¡ya disponible!');
});
it('keeps Maratón and season tracking under "Más opciones", collapsed by default', () => {
 const {container}=render(<AnimeDetailModal {...modalProps()} setAnimeSeason={vi.fn()}/>);
 const more=container.querySelector('details.detail-progress-more');
 expect(more).not.toHaveAttribute('open');
 expect(more.querySelector('summary')).toHaveTextContent('Más opciones');
 expect(more.contains(screen.getByRole('button',{name:'🔥 Maratón'}))).toBe(true);
 expect(more.contains(screen.getByRole('button',{name:'Seguir por temporadas'}))).toBe(true);
});
it('season controls stay in view once season tracking is on', () => {
 const {container}=render(<AnimeDetailModal {...modalProps()} showAnimeDetail={{...a,_day:'Lunes',currentSeason:2}} setAnimeSeason={vi.fn()}/>);
 const controls=container.querySelector('.season-controls');
 expect(controls).not.toBeNull();
 expect(controls.closest('details.detail-progress-more')).toBeNull();
});
it('finishing an unrated series asks for a score, then finishes and rates it', () => {
 const p=modalProps(); const calls=[];
 p.markAsFinished.mockImplementation(()=>calls.push('finish'));
 p.updateUserRating.mockImplementation(()=>calls.push('rate'));
 render(<AnimeDetailModal {...p} showAnimeDetail={{...a,_day:'Lunes',currentEp:5,userRating:0}}/>);
 fireEvent.click(screen.getByRole('button',{name:'✓ Finalizar'}));
 expect(p.markAsFinished).not.toHaveBeenCalled();
 const prompt=screen.getByRole('group',{name:'¿Qué te pareció?'});
 fireEvent.click(within(prompt).getByRole('button',{name:'4 de 5 estrellas'}));
 expect(p.markAsFinished).toHaveBeenCalledWith(expect.objectContaining({id:a.id}),'Lunes');
 expect(p.updateUserRating).toHaveBeenCalledWith(a.id,4);
 expect(calls).toEqual(['finish','rate']); // la nota cae sobre la entrada ya movida a Vistas
 expect(p.setShowAnimeDetail).toHaveBeenCalledWith(null);
});
it('the score prompt can be skipped or cancelled', () => {
 const p=modalProps();
 render(<AnimeDetailModal {...p} showAnimeDetail={{...a,_day:'Lunes',currentEp:5,userRating:0}}/>);
 fireEvent.click(screen.getByRole('button',{name:'✓ Finalizar'}));
 fireEvent.click(screen.getByRole('button',{name:'Cancelar'}));
 expect(screen.getByRole('button',{name:'✗ Dropear'})).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'✓ Finalizar'}));
 fireEvent.click(screen.getByRole('button',{name:'Finalizar sin nota'}));
 expect(p.markAsFinished).toHaveBeenCalledTimes(1);
 expect(p.updateUserRating).not.toHaveBeenCalled();
});
it('moves "Tu valoración" into the main block once the series is complete or already watched', () => {
 const done=render(<AnimeDetailModal {...modalProps()} showAnimeDetail={{...a,_day:'Lunes',currentEp:12,episodes:12}}/>);
 expect(done.container.querySelector('.detail-primary .detail-rating-section')).not.toBeNull();
 done.unmount();
 const watching=render(<AnimeDetailModal {...modalProps()} showAnimeDetail={{...a,_day:'Lunes',currentEp:3,episodes:12}}/>);
 expect(watching.container.querySelector('.detail-primary .detail-rating-section')).toBeNull();
 expect(watching.container.querySelectorAll('.detail-rating-section')).toHaveLength(1);
});
