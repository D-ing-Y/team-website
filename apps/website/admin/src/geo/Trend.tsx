import { useState } from 'react';
import { color, pct, type Overview } from './data';

export function Trend({ data }: { data: Overview }) {
  const { ranking, trend, brand } = data;
  const [index, hover] = useState<number>();
  const [hidden, toggle] = useState<string[]>([]);
  const series = ranking.map(item => item.brand).sort((a, b) => Number(b === brand) - Number(a === brand));
  const point = index === undefined ? undefined : trend[index];
  const x = (i: number) => i * 100 / (trend.length - 1);
  return <>
    <div className="plot" tabIndex={0} role="group" aria-label="每日提及率，用左右键查看"
      onKeyDown={e => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          hover(Math.max(0, Math.min(trend.length - 1, (index ?? 0) + (e.key === 'ArrowRight' ? 1 : -1))));
        }
      }}
      onPointerMove={e => {
        const rect = e.currentTarget.getBoundingClientRect();
        hover(Math.round(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * (trend.length - 1)));
      }} onPointerLeave={() => hover(undefined)} onBlur={() => hover(undefined)}>
      {[0, 25, 50, 75, 100].map(n =>
        <div key={n} className="gridline" style={{ bottom: n + '%' }}><span>{n}%</span></div>)}
      {trend.map(({ day }, i) =>
        (i % Math.ceil((trend.length - 1) / 5) === 0 || i === trend.length - 1) &&
        <small key={day} style={{ left: x(i) + '%' }}>{day.slice(5)}</small>)}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {ranking.map((item, j) => {
          if (hidden.includes(item.brand)) return null;
          const path = trend.map(({ rates }, i) => rates[j] === null ? '' :
            (trend[i - 1]?.rates[j] == null ? 'M' : 'L') + x(i) + ' ' + (100 - rates[j]!)).join(' ');
          return <path key={item.brand} d={path} vectorEffect="non-scaling-stroke" fill="none"
            stroke={color(series.indexOf(item.brand))} strokeWidth={item.brand === brand ? 2.8 : 2}
            strokeLinejoin="round" strokeLinecap="round" />;
        })}
      </svg>
      {trend.map(({ day, rates }, i) => rates.map((rate, j) =>
        rate != null && !hidden.includes(ranking[j].brand) &&
        (i === index || trend.length === 7 || (trend[i - 1]?.rates[j] == null && trend[i + 1]?.rates[j] == null)) &&
        <i key={day + j} style={{ left: x(i) + '%', bottom: rate + '%', background: color(series.indexOf(ranking[j].brand)) }} />
      ))}
      {index !== undefined && point && <div className="cursor" style={{ left: x(index) + '%' }}>
        <div className="plot-tip" style={x(index) > 50 ? { right: 10 } : { left: 10 }}>
          <strong>{point.day}</strong>
          {ranking.map((item, j) => !hidden.includes(item.brand) &&
            <div key={item.brand}>{item.brand}　{point.rates[j] == null ? '无样本' : pct(point.rates[j]!)}</div>)}
        </div>
      </div>}
    </div>
    <div className="legend">{series.map((name, i) =>
      <button key={name} aria-pressed={!hidden.includes(name)}
        onClick={() => toggle(hidden.includes(name) ? hidden.filter(n => n !== name) : [...hidden, name])}>
        <b style={{ background: color(i) }} />{name}
      </button>)}</div>
  </>;
}
