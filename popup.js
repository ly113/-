let extractedData = null;
let tableHeaders = [];
let isExtracting = false;
const DEFAULT_SELECTOR = '#app-root-wrapper > section > nav > ul > li.andes-pagination__button.andes-pagination__button--next > a > span';

// DOM元素
const startBtn = document.getElementById('startExtract');
const stopBtn = document.getElementById('stopExtract');
const messageEl = document.getElementById('message');
const progressContainer = document.getElementById('progressContainer');
const progressBar = document.getElementById('progressBar');
const pageInfo = document.getElementById('pageInfo');
const rowInfo = document.getElementById('rowInfo');
const toggleConfig = document.getElementById('toggleConfig');
const configContent = document.getElementById('configContent');
const configArrow = document.getElementById('configArrow');
const nextPageSelector = document.getElementById('nextPageSelector');
const loadDelay = document.getElementById('loadDelay');
const maxPages = document.getElementById('maxPages');
const saveConfigBtn = document.getElementById('saveConfig');
const resultStats = document.getElementById('resultStats');
const resultPreview = document.getElementById('resultPreview');
const exportButtons = document.getElementById('exportButtons');
const exportCsv = document.getElementById('exportCsv');
const exportJson = document.getElementById('exportJson');
const filteredNote = document.getElementById('filteredNote');

// 初始化
document.addEventListener('DOMContentLoaded', () => {
    chrome.storage.sync.get(['paginationConfig'], (res) => {
        if (res.paginationConfig) {
            nextPageSelector.value = res.paginationConfig.nextPageSelector || DEFAULT_SELECTOR;
            loadDelay.value = res.paginationConfig.loadDelay || 3000;
            maxPages.value = res.paginationConfig.maxPages || 50;
        }
    });

    chrome.runtime.onMessage.addListener((req) => {
        if (req.action === "extractionProgress") {
            updateProgress(req.currentPage, req.maxPages, req.rowCount);
        }
    });
});

// 切换配置区域
toggleConfig.addEventListener('click', () => {
    const isOpen = configContent.style.maxHeight;
    configContent.style.maxHeight = isOpen ? null : `${configContent.scrollHeight}px`;
    configArrow.style.transform = isOpen ? 'rotate(0deg)' : 'rotate(180deg)';
});

// 保存配置
saveConfigBtn.addEventListener('click', () => {
    const config = {
        nextPageSelector: nextPageSelector.value,
        loadDelay: parseInt(loadDelay.value) || 3000,
        maxPages: parseInt(maxPages.value) || 50
    };
    chrome.storage.sync.set({ paginationConfig: config }, () => {
        showMessage("配置保存成功", "success");
    });
});

// 开始提取
startBtn.addEventListener('click', () => {
    resetUI();
    isExtracting = true;
    startBtn.style.display = 'none';
    stopBtn.style.display = 'block';
    progressContainer.style.display = 'block';
    showMessage("开始提取货件数据...", "success");

    const userConfig = {
        nextPageSelector: nextPageSelector.value,
        loadDelay: parseInt(loadDelay.value) || 3000,
        maxPages: parseInt(maxPages.value) || 50
    };

    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        chrome.tabs.sendMessage(tabs[0].id, { action: "extractTableData", config: userConfig }, (res) => {
            isExtracting = false;
            startBtn.style.display = 'block';
            stopBtn.style.display = 'none';

            if (chrome.runtime.lastError) {
                showMessage("提取中断，请刷新页面重试", "error");
                return;
            }

            if (res.success) {
                extractedData = res.data;
                // 固定表头：货件号、发货数量、收货数量
                tableHeaders = ['货件号', '发货数量', '收货数量'];

                // 处理并筛选数据
                const processedData = processDataForExport(extractedData);
                const filteredCount = res.totalRows - processedData.length;

                showMessage(`提取完成！共${res.totalPages}页，原始${res.totalRows}行，筛选后${processedData.length}行`, "success");
                resultStats.textContent = `总页数：${res.totalPages} | 原始总行数：${res.totalRows} | 筛选后总行数：${processedData.length} | 过滤掉：${filteredCount}行`;
                resultPreview.innerHTML = createTablePreview(extractedData);
                exportButtons.style.display = 'flex';
                filteredNote.style.display = filteredCount > 0 ? 'block' : 'none';
            } else {
                showMessage(res.message, "error");
                if (res.partialData?.length) {
                    extractedData = res.partialData;
                    tableHeaders = ['货件号', '发货数量', '收货数量'];

                    const processedData = processDataForExport(extractedData);
                    const originalCount = res.partialData.reduce((s,p)=>s+p.rowCount,0);
                    const filteredCount = originalCount - processedData.length;

                    resultStats.textContent = `已提取${res.pagesExtracted}页 | 原始行数：${originalCount} | 筛选后：${processedData.length} | 过滤掉：${filteredCount}行`;
                    resultPreview.innerHTML = createTablePreview(extractedData);
                    exportButtons.style.display = 'flex';
                    filteredNote.style.display = filteredCount > 0 ? 'block' : 'none';
                }
            }
        });
    });
});

// 停止提取
stopBtn.addEventListener('click', () => {
    if (!isExtracting) return;
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        chrome.tabs.sendMessage(tabs[0].id, { action: "stopExtraction" });
    });
    isExtracting = false;
    startBtn.style.display = 'block';
    stopBtn.style.display = 'none';
    showMessage("已停止提取", "success");
});

// 导出CSV
exportCsv.addEventListener('click', () => {
    if (!extractedData) return;
    const csv = convertToCSV(extractedData, tableHeaders);
    downloadFile(csv, `货件数据_${new Date().getTime()}.csv`, 'text/csv');
});

// 导出JSON
exportJson.addEventListener('click', () => {
    if (!extractedData) return;
    const processedData = processDataForExport(extractedData);
    const jsonData = {
        extractTime: new Date().toLocaleString(),
        totalPages: extractedData.length,
        originalTotalRows: extractedData.reduce((s,p)=>s+p.rowCount,0),
        filteredTotalRows: processedData.length,
        headers: tableHeaders,
        data: processedData
    };
    downloadFile(JSON.stringify(jsonData, null, 2), `货件数据_${new Date().getTime()}.json`, 'application/json');
});

/**
 * 从字符串中提取所有数字部分并拼接
 */
function extractNumbersFromString(str) {
    if (!str || typeof str !== 'string') return '';
    // 匹配所有数字字符并拼接
    const numbers = str.match(/\d+/g);
    return numbers ? numbers.join('') : '';
}

/**
 * 验证是否为有效数字（整数或小数）
 */
function isNumeric(value) {
    if (typeof value !== 'string') return false;
    return /^-?\d+(\.\d+)?$/.test(value.trim());
}

/**
 * 处理数据：
 * 1. 第一列只保留数字部分（货件号）
 * 2. 拆分第二列到发货数量/收货数量
 * 3. 筛选收货数量为数字且货件号不为空的行
 */
function processDataForExport(pagesData) {
    const allData = pagesData.flatMap(page => page.data);

    return allData
        .map(row => {
            const processedRow = {};
            // 第一列：只保留数字部分作为货件号
            const firstColValue = row.data[Object.keys(row.data)[0]] || '';
            processedRow['货件号'] = extractNumbersFromString(firstColValue);

            // 处理第二列（发货数量）和第三列（收货数量）
            const secondColValue = row.data[Object.keys(row.data)[1]] || '';
            const [beforeSlash, afterSlash] = secondColValue.split('/');

            processedRow['发货数量'] = beforeSlash || secondColValue;
            processedRow['收货数量'] = afterSlash || '';

            return processedRow;
        })
        // 筛选出收货数量为有效数字且货件号不为空的行
        .filter(row => isNumeric(row['收货数量']) && row['货件号'] !== '');
}

/**
 * 创建表格预览
 */
function createTablePreview(pagesData) {
    const processedData = processDataForExport(pagesData);
    const previewData = processedData.slice(0, 10);

    if (previewData.length === 0) return '<div style="text-align:center; padding:8px;">无符合条件的数据</div>';

    let html = `<table><thead><tr>`;
    // 三列表头
    tableHeaders.forEach((header, idx) => {
        html += `<th>${header}（${idx+1}）</th>`;
    });
    html += `</tr></thead><tbody>`;

    // 三列数据
    previewData.forEach(row => {
        html += `<tr>`;
        tableHeaders.forEach(header => {
            html += `<td>${row[header] || ''}</td>`;
        });
        html += `</tr>`;
    });

    if (processedData.length > 10) {
        html += `<tr><td colspan="3" style="text-align:center;">... 还有${processedData.length - 10}行未显示</td></tr>`;
    }

    html += `</tbody></table>`;
    return html;
}

/**
 * 转换为CSV
 */
function convertToCSV(pagesData, headers) {
    const processedData = processDataForExport(pagesData);

    // 添加表头
    let csv = headers.join(',') + '\n';

    processedData.forEach(row => {
        const values = headers.map(header => `"${(row[header] || '').replace(/"/g, '""')}"`);
        csv += values.join(',') + '\n';
    });

    return '\ufeff' + csv; // 添加UTF-8 BOM解决Excel乱码
}

/**
 * 下载文件
 */
function downloadFile(content, fileName, type) {
    const blob = new Blob([content], { type: `${type};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }, 0);
}

/**
 * 更新进度
 */
function updateProgress(currentPage, maxPages, rowCount) {
    const percent = (currentPage / maxPages) * 100;
    progressBar.style.width = `${percent}%`;
    pageInfo.textContent = `第 ${currentPage}/${maxPages} 页`;
    rowInfo.textContent = `${rowCount} 行`;
    showMessage(`正在提取第 ${currentPage} 页...`, "success");
}

/**
 * 显示消息
 */
function showMessage(text, type) {
    messageEl.textContent = text;
    messageEl.className = `message ${type}`;
}

/**
 * 重置UI
 */
function resetUI() {
    messageEl.textContent = '';
    messageEl.className = 'message';
    progressBar.style.width = '0%';
    pageInfo.textContent = '第 0/0 页';
    rowInfo.textContent = '0 行';
    resultStats.textContent = '';
    resultPreview.innerHTML = '';
    exportButtons.style.display = 'none';
    filteredNote.style.display = 'none';
    extractedData = null;
    tableHeaders = [];
}
