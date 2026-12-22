const salesMonths = [
    "January","February","March","April","May","June",
    "July","August","September","October","November","December"
];
const salesMetrics = {
    totalSales:{label:"Total",field:"totalSales",color:"#2563eb"},
    cashCollected:{label:"Cash Collected",field:"cashCollected",color:"#0f9f83"},
    outstanding:{label:"Outstanding",field:"outstanding",color:"#d97706"}
};
const salesCurrency = new Intl.NumberFormat("en-IN",{
    style:"currency",
    currency:"INR",
    minimumFractionDigits:2,
    maximumFractionDigits:2
});
const svgNamespace = "http://www.w3.org/2000/svg";
const currentDate = new Date();
const monthSelector = document.getElementById("salesMonth");
const yearSelector = document.getElementById("salesYear");
let salesData = null;
let selectedMetric = "totalSales";
let tableView = "daily";
let sortField = "period";
let sortDirection = "asc";
let lastYearOptions = "";
let requestSequence = 0;

salesMonths.forEach((month,index)=>{
    const option = document.createElement("option");
    option.value = String(index+1);
    option.textContent = month;
    monthSelector.appendChild(option);
});
monthSelector.value = String(currentDate.getMonth()+1);

monthSelector.addEventListener("change",loadSalesAnalytics);
yearSelector.addEventListener("change",loadSalesAnalytics);
document.getElementById("salesSearch").addEventListener("input",renderSalesTable);
document.querySelectorAll(".sales-filter").forEach(button=>{
    button.addEventListener("click",()=>{
        selectMetric(button.dataset.metric);
    });
});
document.getElementById("dailyTableView").addEventListener("click",()=>selectTableView("daily"));
document.getElementById("monthlyTableView").addEventListener("click",()=>selectTableView("monthly"));
document.querySelectorAll(".sales-sort-button").forEach(button=>{
    button.addEventListener("click",()=>sortSalesTable(button.dataset.sort));
});

function formatSalesCurrency(value){
    return salesCurrency.format(Number(value || 0));
}

function formatAxisCurrency(value){
    return `₹${Math.round(Number(value || 0)).toLocaleString("en-IN")}`;
}

function metricDescription(){
    return salesMetrics[selectedMetric].label;
}

function selectMetric(metric){
    if(!salesMetrics[metric]){
        return;
    }
    selectedMetric = metric;
    sortField = metric;
    sortDirection = "desc";
    document.querySelectorAll(".sales-filter").forEach(button=>{
        const active = button.dataset.metric === metric;
        button.classList.toggle("is-active",active);
        button.setAttribute("aria-pressed",String(active));
    });
    updateDisplayedAnalytics();
}

function selectTableView(view){
    if(view !== "daily" && view !== "monthly"){
        return;
    }
    tableView = view;
    sortField = "period";
    sortDirection = "asc";
    document.getElementById("dailyTableView").classList.toggle("is-active",view === "daily");
    document.getElementById("dailyTableView").setAttribute("aria-pressed",String(view === "daily"));
    document.getElementById("monthlyTableView").classList.toggle("is-active",view === "monthly");
    document.getElementById("monthlyTableView").setAttribute("aria-pressed",String(view === "monthly"));
    updateDisplayedAnalytics();
}

function sortSalesTable(field){
    if(!["period","totalSales","cashCollected","outstanding"].includes(field)){
        return;
    }
    if(sortField === field){
        sortDirection = sortDirection === "asc" ? "desc" : "asc";
    }
    else{
        sortField = field;
        sortDirection = field === "period" ? "asc" : "desc";
    }
    renderSalesTable();
}

function updateYearOptions(years,selectedYear){
    const values = Array.from(new Set(years.map(Number).filter(year=>
        Number.isInteger(year) && year >= 1900 && year <= 9998
    ))).sort((first,second)=>second-first);
    if(!values.includes(selectedYear)){
        values.unshift(selectedYear);
    }
    const signature = values.join(",");
    if(signature === lastYearOptions){
        return;
    }
    lastYearOptions = signature;
    yearSelector.replaceChildren();
    values.forEach(year=>{
        const option = document.createElement("option");
        option.value = String(year);
        option.textContent = String(year);
        yearSelector.appendChild(option);
    });
    yearSelector.value = String(selectedYear);
}

async function loadSalesAnalytics(){
    const year = Number(yearSelector.value || currentDate.getFullYear());
    const month = Number(monthSelector.value);
    const requestId = ++requestSequence;
    const status = document.getElementById("salesLoadStatus");
    status.textContent = "Loading sales data…";

    try{
        const response = await fetch(
            `/invoices/sales-analytics?year=${encodeURIComponent(year)}&month=${encodeURIComponent(month)}`
        );
        let result;
        try{
            result = await response.json();
        }
        catch(error){
            throw new Error("The sales analytics response could not be read.");
        }
        if(!response.ok){
            throw new Error(result && result.message || "Sales analytics could not be loaded.");
        }
        if(requestId !== requestSequence){
            return;
        }
        salesData = result;
        updateYearOptions(result.years || [year],year);
        status.textContent = "";
        updateDisplayedAnalytics();
    }
    catch(error){
        if(requestId !== requestSequence){
            return;
        }
        console.error("Sales analytics could not be loaded:",error);
        status.textContent = error.message || "Sales analytics could not be loaded.";
    }
}

function updateDisplayedAnalytics(){
    if(!salesData){
        return;
    }

    const summary = tableView === "daily"
        ? salesData.summary.month
        : salesData.summary.year;
    const periodLabel = tableView === "daily"
        ? `${salesMonths[salesData.month-1]} ${salesData.year}`
        : String(salesData.year);

    document.getElementById("summaryTotalSales").textContent =
        formatSalesCurrency(summary.totalSales);
    document.getElementById("summaryCashCollected").textContent =
        formatSalesCurrency(summary.cashCollected);
    document.getElementById("summaryOutstanding").textContent =
        formatSalesCurrency(summary.outstanding);
    ["Total","Cash","Outstanding"].forEach((name,index)=>{
        const id = ["summaryPeriodTotal","summaryPeriodCash","summaryPeriodOutstanding"][index];
        document.getElementById(id).textContent = index===1
            ? `Cash method · ${periodLabel}`
            : periodLabel;
    });
    document.querySelectorAll(".sales-summary-card").forEach(card=>{
        card.classList.toggle("is-selected",card.dataset.summaryMetric === selectedMetric);
    });
    document.getElementById("dailyChartSubtitle").textContent =
        `${salesMonths[salesData.month-1]} ${salesData.year} · all ${salesData.daily.length} days`;
    document.getElementById("monthlyChartSubtitle").textContent =
        `January through December ${salesData.year}`;
    const chartMetricLabel = selectedMetric === "totalSales"
        ? "Sales"
        : metricDescription();
    document.getElementById("dailyChartHeading").textContent = `Daily ${chartMetricLabel}`;
    document.getElementById("monthlyChartHeading").textContent = `Monthly ${chartMetricLabel}`;
    document.getElementById("dailyMetricTag").textContent = metricDescription();
    document.getElementById("monthlyMetricTag").textContent = metricDescription();
    document.getElementById("dailyChartDescription").textContent =
        `${metricDescription()} for every day in ${salesMonths[salesData.month-1]} ${salesData.year}.`;
    document.getElementById("monthlyChartDescription").textContent =
        `${metricDescription()} for every month in ${salesData.year}.`;
    document.getElementById("salesTableTitle").textContent =
        tableView === "daily" ? "Daily sales" : "Monthly sales";
    document.getElementById("salesTableDescription").textContent =
        tableView === "daily"
            ? `Every day in ${periodLabel}, including zero-sales days. ${metricDescription()} is highlighted.`
            : `January through December ${salesData.year}, including zero-sales months. ${metricDescription()} is highlighted.`;

    renderChart(
        document.getElementById("dailyChart"),
        salesData.daily,
        "daily",
        document.getElementById("dailyEmptyState")
    );
    renderChart(
        document.getElementById("monthlyChart"),
        salesData.monthly,
        "monthly",
        document.getElementById("monthlyEmptyState")
    );
    renderSalesTable();
}

function svgNode(name,attributes,text){
    const node = document.createElementNS(svgNamespace,name);
    Object.entries(attributes || {}).forEach(([key,value])=>{
        node.setAttribute(key,String(value));
    });
    if(text !== undefined){
        node.textContent = text;
    }
    return node;
}

function appendChartTitle(element,text){
    element.appendChild(svgNode("title",{},text));
}

function renderChart(svg,rows,chartType,emptyState){
    const accessibilityNodes = Array.from(svg.children).filter(element=>
        element.localName === "title" || element.localName === "desc"
    );
    if(accessibilityNodes.length !== 2){
        throw new Error("Sales chart is missing its accessible title or description.");
    }
    svg.replaceChildren(...accessibilityNodes);
    const metric = salesMetrics[selectedMetric];
    const values = rows.map(row=>Number(row[selectedMetric] || 0));
    const noActivity = values.every(value=>value === 0);
    emptyState.classList.toggle("d-none",!noActivity);

    const width = 900;
    const height = 340;
    const left = 82;
    const right = 18;
    const top = 18;
    const bottom = 54;
    const plotWidth = width-left-right;
    const plotHeight = height-top-bottom;
    let minimum = Math.min(0,...values);
    let maximum = Math.max(0,...values);
    if(minimum === 0 && maximum === 0){
        minimum = -1;
        maximum = 1;
    }
    else{
        const padding = (maximum-minimum)*0.08;
        minimum = Math.min(0,minimum-padding);
        maximum = Math.max(0,maximum+padding);
    }
    const yFor = value=>top+(maximum-value)/(maximum-minimum)*plotHeight;
    const zeroY = yFor(0);

    for(let tick=0;tick<=4;tick++){
        const value = minimum+(maximum-minimum)*tick/4;
        const y = yFor(value);
        svg.appendChild(svgNode("line",{
            x1:left,y1:y,x2:width-right,y2:y,class:"chart-grid-line"
        }));
        svg.appendChild(svgNode("text",{
            x:left-10,y:y+4,"text-anchor":"end",class:"chart-axis-label"
        },formatAxisCurrency(value)));
    }

    if(chartType === "daily"){
        const step = rows.length > 1 ? plotWidth/(rows.length-1) : 0;
        const points = rows.map((row,index)=>({
            x:left+index*step,
            y:yFor(values[index]),
            row,
            value:values[index]
        }));
        if(points.length){
            svg.appendChild(svgNode("polyline",{
                points:points.map(point=>`${point.x},${point.y}`).join(" "),
                class:"chart-series-line",
                style:`--chart-series-color:${metric.color}`
            }));
        }
        points.forEach(point=>{
            const circle=svgNode("circle",{
                cx:point.x,cy:point.y,r:4.2,class:"chart-series-point",
                style:`--chart-series-color:${metric.color}`,tabindex:0
            });
            appendChartTitle(circle,`${point.row.period}: ${formatSalesCurrency(point.value)}`);
            svg.appendChild(circle);
        });
        const labelStep = rows.length > 20 ? 5 : 1;
        rows.forEach((row,index)=>{
            if(index % labelStep !== 0 && index !== rows.length-1){
                return;
            }
            const x=left+index*step;
            svg.appendChild(svgNode("text",{
                x,y:height-22,"text-anchor":"middle",class:"chart-axis-label"
            },String(row.day)));
        });
    }
    else{
        const slotWidth=plotWidth/rows.length;
        const barWidth=slotWidth*.55;
        rows.forEach((row,index)=>{
            const value=values[index];
            const x=left+index*slotWidth+(slotWidth-barWidth)/2;
            const valueY=yFor(value);
            const bar=svgNode("rect",{
                x,
                y:Math.min(valueY,zeroY),
                width:barWidth,
                height:Math.max(Math.abs(zeroY-valueY),1),
                class:"chart-series-bar",
                style:`--chart-series-color:${metric.color}`,
                tabindex:0
            });
            appendChartTitle(bar,`${row.label}: ${formatSalesCurrency(value)}`);
            svg.appendChild(bar);
            svg.appendChild(svgNode("text",{
                x:x+barWidth/2,y:height-22,"text-anchor":"middle",class:"chart-axis-label"
            },row.label.slice(0,3)));
        });
    }
}

function renderSalesTable(){
    if(!salesData){
        return;
    }
    const rows = tableView === "daily" ? salesData.daily : salesData.monthly;
    const query = document.getElementById("salesSearch").value.trim().toLocaleLowerCase();
    const filtered = rows.filter(row=>{
        const periodLabel=tableView === "daily"
            ? formatDailyPeriod(row)
            : `${row.label} ${salesData.year}`;
        return `${periodLabel} ${row.period}`.toLocaleLowerCase().includes(query);
    }).sort((first,second)=>{
        let comparison;
        if(sortField === "period"){
            comparison=first.period.localeCompare(second.period);
        }
        else{
            comparison=Number(first[sortField])-Number(second[sortField]);
        }
        return sortDirection === "asc" ? comparison : -comparison;
    });

    const body=document.getElementById("salesTableBody");
    if(filtered.length === 0){
        body.innerHTML='<tr class="table-empty-row"><td colspan="4">No matching periods found.</td></tr>';
    }
    else{
        body.innerHTML=filtered.map(row=>{
            const periodLabel=tableView === "daily"
                ? formatDailyPeriod(row)
                : `${row.label} ${salesData.year}`;
            return `
                <tr>
                    <td class="period-cell">${periodLabel}</td>
                    <td class="money-cell ${selectedMetric==="totalSales"?"is-selected-metric":""}">${formatSalesCurrency(row.totalSales)}</td>
                    <td class="money-cell ${selectedMetric==="cashCollected"?"is-selected-metric":""}">${formatSalesCurrency(row.cashCollected)}</td>
                    <td class="money-cell ${selectedMetric==="outstanding"?"is-selected-metric":""}">${formatSalesCurrency(row.outstanding)}</td>
                </tr>`;
        }).join("");
    }

    document.querySelectorAll(".sales-data-table thead th").forEach(header=>{
        const field=header.dataset.column;
        header.setAttribute("aria-sort",field===sortField
            ? sortDirection==="asc" ? "ascending" : "descending"
            : "none");
    });
    const hasActivity=rows.some(row=>
        Number(row.totalSales)!==0 ||
        Number(row.cashCollected)!==0 ||
        Number(row.outstanding)!==0
    );
    document.getElementById("salesTableEmpty").classList.toggle("d-none",hasActivity);
}

function formatDailyPeriod(row){
    const date=new Date(salesData.year,salesData.month-1,row.day,12);
    return new Intl.DateTimeFormat("en-IN",{
        day:"numeric",
        month:"short",
        year:"numeric"
    }).format(date);
}

loadSalesAnalytics();
