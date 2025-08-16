{
    // 默认配置
    const DEFAULT_CONFIG = {
        nextPageSelector: '#app-root-wrapper > section > nav > ul > li.andes-pagination__button.andes-pagination__button--next > a > span',
        loadDelay: 3000,
        maxPages: 50,
        isNextPageDisabled: (nextBtn) => {
            const clickableBtn = nextBtn.closest('a') || nextBtn;
            return (
                clickableBtn.disabled ||
                clickableBtn.classList.contains('andes-pagination__button--disabled') ||
                clickableBtn.style.pointerEvents === 'none' ||
                clickableBtn.getAttribute('aria-disabled') === 'true'
            );
        }
    };

    let allPagesData = [];
    let currentPage = 1;
    let isExtracting = false;
    let tableObserver = null;

    // 监听来自popup的消息
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
        if (request.action === "extractTableData") {
            if (isExtracting) {
                sendResponse({ success: false, message: "正在提取中，请勿重复触发" });
                return true;
            }

            // 重置状态
            allPagesData = [];
            currentPage = 1;
            isExtracting = true;

            // 合并配置
            const config = { ...DEFAULT_CONFIG, ...request.config };
            config.isNextPageDisabled = DEFAULT_CONFIG.isNextPageDisabled;

            // 验证下一页按钮
            if (config.maxPages > 1 && !document.querySelector(config.nextPageSelector)) {
                isExtracting = false;
                sendResponse({ success: false, message: `未找到下一页按钮，选择器：${config.nextPageSelector}` });
                return true;
            }

            // 开始提取
            extractPageData(config)
                .then(() => {
                    isExtracting = false;
                    sendResponse({
                        success: true,
                        data: allPagesData,
                        totalPages: allPagesData.length,
                        totalRows: allPagesData.reduce((sum, page) => sum + page.rowCount, 0)
                    });
                })
                .catch(error => {
                    isExtracting = false;
                    sendResponse({
                        success: false,
                        message: `提取失败：${error.message}`,
                        partialData: allPagesData,
                        pagesExtracted: allPagesData.length
                    });
                });
            return true;
        } else if (request.action === "stopExtraction") {
            // 停止提取
            isExtracting = false;
            if (tableObserver) tableObserver.disconnect();
            sendResponse({ success: true, message: "已停止提取" });
            return true;
        }
    });

    /**
     * 提取当前页数据
     */
    async function extractPageData(config) {
        if (!isExtracting) throw new Error("提取已被中断");

        // 等待表格加载
        const tableBody = await waitForTableLoad();
        if (!tableBody) throw new Error("未找到表格（.andes-table__body）");

        // 提取当前页数据（仅前两列）
        const { headers, data, rowCount } = extractCurrentPageData(tableBody);
        allPagesData.push({ pageNumber: currentPage, headers, data, rowCount });

        // 发送进度
        chrome.runtime.sendMessage({
            action: "extractionProgress",
            currentPage,
            maxPages: config.maxPages,
            rowCount: allPagesData.reduce((sum, p) => sum + p.rowCount, 0)
        });

        // 处理下一页
        if (currentPage < config.maxPages && isExtracting) {
            const nextBtn = document.querySelector(config.nextPageSelector);
            if (nextBtn && !config.isNextPageDisabled(nextBtn)) {
                nextBtn.closest('a')?.click();
                currentPage++;
                await new Promise(resolve => setTimeout(resolve, config.loadDelay));
                return extractPageData(config);
            }
        }
        return true;
    }

    /**
     * 等待表格加载完成
     */
    function waitForTableLoad() {
        return new Promise(resolve => {
            let loadTimer = null;
            const tableBody = document.querySelector('.andes-table__body');
            if (tableBody && tableBody.querySelectorAll('.andes-table__row').length > 0) {
                resolve(tableBody);
                return;
            }

            // 监听表格DOM变化
            tableObserver = new MutationObserver((mutations) => {
                if (!isExtracting) {
                    tableObserver.disconnect();
                    clearTimeout(loadTimer);
                    resolve(null);
                    return;
                }
                const newTableBody = document.querySelector('.andes-table__body');
                if (newTableBody && newTableBody.querySelectorAll('.andes-table__row').length > 0) {
                    tableObserver.disconnect();
                    clearTimeout(loadTimer);
                    resolve(newTableBody);
                }
            });

            tableObserver.observe(document.body, { childList: true, subtree: true });
            // 超时兜底
            loadTimer = setTimeout(() => {
                tableObserver.disconnect();
                resolve(tableBody || null);
            }, 5000);
        });
    }

    /**
     * 提取当前页表格数据（仅前两列）
     */
    function extractCurrentPageData(tableBody) {
        // 提取表头（仅前两列）
        const headers = [];
        document.querySelectorAll('.andes-table__header').forEach((header, index) => {
            if (index < 2) {
                headers.push(extractTextFromElement(header));
            }
        });
        // 表头不足两列时补充默认值
        while (headers.length < 2) {
            headers.push(`列${headers.length + 1}`);
        }

        // 提取行数据（仅前两列）
        const data = [];
        const rows = tableBody.querySelectorAll('.andes-table__row');
        rows.forEach((row, rowIndex) => {
            const rowData = {};
            const cells = row.querySelectorAll('.andes-table__column');
            for (let i = 0; i < 2; i++) {
                const cell = cells[i];
                const cellText = cell ? extractTextFromElement(cell) : '';
                rowData[headers[i]] = cellText;
            }
            data.push({ pageIndex: currentPage, rowIndex: rowIndex + 1, data: rowData });
        });

        return { headers, data, rowCount: data.length };
    }

    /**
     * 优化文本提取
     */
    function extractTextFromElement(element) {
        let text = element.textContent || '';
        text = text.replace(/[\u200B-\u200D\uFEFF]/g, '').trim(); // 清理特殊字符
        text = text.replace(/\u00A0/g, ' '); // 替换不间断空格
        return text;
    }
}
