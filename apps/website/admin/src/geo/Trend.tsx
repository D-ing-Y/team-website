import { useState } from 'react';
import { color, pct } from './data';

type Plot = {
  brand: string;
  ranking: { brand: string }[];
  trend: { day: string; rates: (number | null)[]; end?: string; total?: number; mentions?: number }[];
};

type Props = {
  data: Plot;
  label?: string;
  comparison?: { selected: string[]; colorFor: (brand: string) => string };
};

export function Trend({ data, label = '每日提及率', comparison }: Props) {
  const { ranking, trend, brand } = data;
  const [index, hover] = useState<number>();
  const [hidden, toggle] = useState<string[]>([]);
  const series = ranking.map(item => item.brand).sort((a, b) => Number(b === brand) - Number(a === brand));
  const visible = ranking.map(({ brand }, column) => ({
    brand, column, ink: comparison?.colorFor(brand) ?? color(series.indexOf(brand)),
  })).filter(s => comparison ? comparison.selected.includes(s.brand) : !hidden.includes(s.brand));
  const peak = comparison ? Math.max(0, ...trend.flatMap(d => visible.map(s => d.rates[s.column] ?? 0))) : 100;
  const ceiling = [1, 5, 10, 20, 40, 60, 80, 100].find(n => n >= peak) ?? 100;
  const grid = comparison && ceiling % 4 !== 0 ? [0, 20, 40, 60, 80, 100] : [0, 25, 50, 75, 100];
  const point = index === undefined ? undefined : trend[index];
  const x = (i: number) => trend.length === 1 ? 50 : i * 100 / (trend.length - 1);
  const y = (rate: number) => rate * 100 / ceiling;
  const tickCount = Math.min(trend.length, 6);
  const ticks = Array.from({ length: tickCount }, (_, n) =>
    Math.round(n * (trend.length - 1) / Math.max(1, tickCount - 1)));
  function inspect(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    hover(Math.round(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * (trend.length - 1)));
  }
  return <>
    <div className="plot" tabIndex={0} role="group" aria-label={label + '，用左右键查看'}
      onKeyDown={e => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          hover(Math.max(0, Math.min(trend.length - 1, (index ?? 0) + (e.key === 'ArrowRight' ? 1 : -1))));
        }
        if (e.key === 'Escape') hover(undefined);
      }}
      onPointerMove={inspect} onPointerDown={inspect}
      onPointerLeave={e => { if (e.pointerType !== 'touch') hover(undefined); }} onBlur={() => hover(undefined)}>
      {grid.map(n =>
        <div key={n} className="gridline" style={{ bottom: n + '%' }}><span>{n * ceiling / 100}%</span></div>)}
      {ticks.map(i => <small key={i} style={{ left: x(i) + '%' }}>{trend[i].day.slice(5)}</small>)}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {visible.map(({ brand: name, column, ink }) => {
          const path = trend.map(({ rates }, i) => rates[column] === null ? '' :
            (trend[i - 1]?.rates[column] == null ? 'M' : 'L') + x(i) + ' ' + (100 - y(rates[column]!))).join(' ');
          return <path key={name} d={path} vectorEffect="non-scaling-stroke" fill="none"
            stroke={ink} strokeWidth={name === brand ? 2.8 : 2} strokeLinejoin="round" strokeLinecap="round" />;
        })}
      </svg>
      {trend.map(({ day, rates }, i) => visible.map(({ column, ink }) => {
        const rate = rates[column];
        if (rate == null) return null;
        const isolated = trend[i - 1]?.rates[column] == null && trend[i + 1]?.rates[column] == null;
        return (i === index || trend.length === 7 || isolated || (comparison && trend.length <= 30)) &&
          <i key={day + column} style={{ left: x(i) + '%', bottom: y(rate) + '%', background: ink }} />;
      }))}
      {index !== undefined && point && <div className="cursor" style={{ left: x(index) + '%' }}>
        <div className="plot-tip" role="status" style={x(index) > 50 ? { right: 10 } : { left: 10 }}>
          <strong>{point.day}{point.end && point.end !== point.day && ' 至 ' + point.end.slice(5)}</strong>
          {!!point.total && <div>{point.mentions != null && '提及 ' + point.mentions + ' / '}{point.total} 条回答</div>}
          {visible.map(({ brand: name, column, ink }) =>
            <div className="plot-value" key={name}>
              {comparison && <b style={{ background: ink }} />}
              <span>{name}</span>　{point.rates[column] == null ? '无样本' : pct(point.rates[column]!)}
            </div>)}
        </div>
      </div>}
    </div>
    {!comparison && <div className="legend">{series.map((name, i) =>
      <button key={name} aria-pressed={!hidden.includes(name)}
        onClick={() => toggle(hidden.includes(name) ? hidden.filter(n => n !== name) : [...hidden, name])}>
        <b style={{ background: color(i) }} />{name}
      </button>)}</div>}
  </>;
}
