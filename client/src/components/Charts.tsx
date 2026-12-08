import React from 'react';
import {
  AreaChart,Area,XAxis,YAxis,Tooltip,
  ResponsiveContainer,CartesianGrid,
  PieChart,Pie,Cell
} from 'recharts';

export function CallActivityChart({data}:{data:any[]}){
  return (
    <ResponsiveContainer width="100%" height={280}>
      <AreaChart data={data}>
        <CartesianGrid strokeDasharray="4 4" vertical={false}/>
        <XAxis dataKey="_id" tick={{fontSize:11}}/>
        <YAxis allowDecimals={false}/>
        <Tooltip/>
        <Area type="monotone" dataKey="calls" stroke="#0284c7" fill="#e0f2fe"/>
        <Area type="monotone" dataKey="qualified" stroke="#16a34a" fill="#dcfce7"/>
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function CallClassificationChart({data,colors}:{data:any[];colors:string[]}){
  return (
    <ResponsiveContainer width="100%" height={200}>
      <PieChart>
        <Pie data={data} dataKey="count" nameKey="_id" innerRadius={54} outerRadius={82}>
          {data.map((_:any,i:number)=>(
            <Cell key={i} fill={colors[i%colors.length]}/>
          ))}
        </Pie>
        <Tooltip/>
      </PieChart>
    </ResponsiveContainer>
  );
}
