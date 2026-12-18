const { parseDictFile, serializeDictYaml } = require('./dictParseCore')

const PARSE_YIELD_THRESHOLD = 50000
const SERIALIZE_YIELD_THRESHOLD = 10000

// 大词库经 Web Worker 传递数十万对象会触发主线程结构化克隆与双倍内存，耗时远超解析本身。
// 让出一个宏任务确保「载入中 / 保存中」文案先渲染，再直接执行单遍解析或序列化。
function runOnNextTick(fn) {
    return new Promise((resolve, reject) => {
        setTimeout(() => {
            try {
                resolve(fn())
            } catch (error) {
                reject(error)
            }
        }, 0)
    })
}

function parseDictAsync(fileContent, isForceProcessInUngroupMode, options) {
    if (!fileContent || fileContent.length < PARSE_YIELD_THRESHOLD) {
        try {
            return Promise.resolve(parseDictFile(fileContent, isForceProcessInUngroupMode, options))
        } catch (error) {
            return Promise.reject(error)
        }
    }
    return runOnNextTick(() => parseDictFile(fileContent, isForceProcessInUngroupMode, options))
}

function serializeDictAsync(dict) {
    const isLarge = dict && dict.wordsOrigin && (
        dict.isGroupMode ? dict.countDictOrigin >= SERIALIZE_YIELD_THRESHOLD : dict.wordsOrigin.length >= SERIALIZE_YIELD_THRESHOLD
    )
    if (!isLarge) {
        try {
            return Promise.resolve(serializeDictYaml(dict))
        } catch (error) {
            return Promise.reject(error)
        }
    }
    return runOnNextTick(() => serializeDictYaml(dict))
}

module.exports = {
    parseDictAsync,
    serializeDictAsync,
}
