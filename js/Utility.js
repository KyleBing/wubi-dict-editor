function $(selector){
    return document.querySelector(selector)
}

// 抖动 dom 元素
function shakeDom(dom){
    let animateClass = 'shake';
    dom.classList.add('animated');
    dom.classList.add(animateClass);
    setTimeout(()=>{
        dom.classList.remove('animated')
        dom.classList.remove(animateClass)
    }, 250)
}

// 抖动 dom 元素 并 聚焦
function shakeDomFocus(dom){
    let animateClass = 'shake';
    dom.classList.add('animated');
    dom.classList.add(animateClass);
    setTimeout(()=>{
        dom.classList.remove('animated')
        dom.classList.remove(animateClass)
    }, 250)
    dom.focus()
}

// 标记大数组或无需响应的对象跳过 Vue 2 响应式劫持（兼容 2.7 的 __v_skip 与 2.6 的 _isVue）
function markNonReactive(value){
    if (value && typeof value === 'object') {
        if (!Object.prototype.hasOwnProperty.call(value, '__v_skip')) {
            Object.defineProperty(value, '__v_skip', { value: true, enumerable: false })
        }
        if (!Object.prototype.hasOwnProperty.call(value, '_isVue')) {
            Object.defineProperty(value, '_isVue', { value: true, enumerable: false })
        }
    }
    return value
}

// 获取字符串的实际 unicode 长度，如：一个 emoji 表情的正确长度应该为 1
function getUnicodeStringLength(str){
    if (!str) return 0
    const len = str.length
    let count = len
    for (let i = 0; i < len; i++){
        const code = str.charCodeAt(i)
        if (code >= 0xD800 && code <= 0xDBFF && i + 1 < len){
            const next = str.charCodeAt(i + 1)
            if (next >= 0xDC00 && next <= 0xDFFF){
                count--
                i++
            }
        }
    }
    return count
}

/**
 * 数组乱序算法
 * @param arr
 * @return {*}
 */
function shuffle(arr) {
    let length = arr.length,
        r = length,
        rand = 0;

    while (r) {
        rand = Math.floor(Math.random() * r--);
        [arr[r], arr[rand]] = [arr[rand], arr[r]];
    }
    return arr;
}


// 格式化时间，输出字符串
function dateFormatter(date, formatString) {
    formatString = formatString || 'yyyy-MM-dd hh:mm:ss'
    let dateRegArray = {
        "M+": date.getMonth() + 1,                      // 月份
        "d+": date.getDate(),                           // 日
        "h+": date.getHours(),                          // 小时
        "m+": date.getMinutes(),                        // 分
        "s+": date.getSeconds(),                        // 秒
        "q+": Math.floor((date.getMonth() + 3) / 3), // 季度
        "S": date.getMilliseconds()                     // 毫秒
    }
    if (/(y+)/.test(formatString)) {
        formatString = formatString.replace(RegExp.$1, (date.getFullYear() + "").substr(4 - RegExp.$1.length))
    }
    for (let section in dateRegArray) {
        if (new RegExp("(" + section + ")").test(formatString)) {
            formatString = formatString.replace(RegExp.$1, (RegExp.$1.length === 1) ? (dateRegArray[section]) : (("00" + dateRegArray[section]).substr(("" + dateRegArray[section]).length)))
        }
    }
    return formatString
}


module.exports = {
    shakeDom, shakeDomFocus, getUnicodeStringLength, dateFormatter, shuffle, markNonReactive
}
