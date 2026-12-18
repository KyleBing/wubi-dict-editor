const EOL = '\n'

function getUnicodeStringLength(str) {
    if (!str) return 0
    const len = str.length
    let count = len
    for (let i = 0; i < len; i++) {
        const code = str.charCodeAt(i)
        if (code >= 0xD800 && code <= 0xDBFF && i + 1 < len) {
            const next = str.charCodeAt(i + 1)
            if (next >= 0xDC00 && next <= 0xDFFF) {
                count--
                i++
            }
        }
    }
    return count
}

function defaultCreateWord(id, code, word, priority, note, indicator) {
    return { id, code, word, priority, note, indicator }
}

function defaultCreateWordGroup(id, groupName, dict) {
    return { id, groupName, dict }
}

function wordFromSlice(body, start, lineEnd, t1, id, createWord) {
    const word = body.slice(start, t1)
    const t2 = body.indexOf('\t', t1 + 1)
    let code
    let priority = ''
    let note = ''
    if (t2 === -1 || t2 >= lineEnd) {
        code = body.slice(t1 + 1, lineEnd)
    } else {
        code = body.slice(t1 + 1, t2)
        const t3 = body.indexOf('\t', t2 + 1)
        if (t3 === -1 || t3 >= lineEnd) {
            priority = body.slice(t2 + 1, lineEnd)
        } else {
            priority = body.slice(t2 + 1, t3)
            const t4 = body.indexOf('\t', t3 + 1)
            note = (t4 === -1 || t4 >= lineEnd)
                ? body.slice(t3 + 1, lineEnd)
                : body.slice(t3 + 1, t4)
        }
    }
    return createWord(id, code, word, priority, note, '')
}

function wordToYamlString(word) {
    if (word.note) {
        return word.word + '\t' + word.code + '\t' + word.priority + '\t' + word.note
    }
    if (word.priority) {
        return word.word + '\t' + word.code + '\t' + word.priority
    }
    return word.word + '\t' + word.code
}

function parseNormalMode(body, createWord) {
    const startPoint = Date.now()
    const len = body.length
    const wordsOrigin = []
    let pos = 0
    let lineCount = 0
    let validIndex = 0

    while (pos <= len) {
        let end = body.indexOf(EOL, pos)
        if (end === -1) end = len
        lineCount++
        let lineEnd = end
        if (lineEnd > pos && body.charCodeAt(lineEnd - 1) === 13) {
            lineEnd--
        }
        const t1 = body.indexOf('\t', pos)
        if (t1 !== -1 && t1 < lineEnd) {
            wordsOrigin.push(wordFromSlice(body, pos, lineEnd, t1, validIndex++, createWord))
        }
        if (end === len) break
        pos = end + 1
    }

    console.log(`处理yaml码表文件：完成，共：${wordsOrigin.length} 条，用时 ${Date.now() - startPoint} ms`)
    return { wordsOrigin, lastIndex: lineCount, lastGroupIndex: 0 }
}

function parseGroupMode(body, createWord, createWordGroup) {
    const startPoint = Date.now()
    const len = body.length
    const wordsGroup = []
    let temp = null
    let lastItemIsEmptyLine = false
    let lastGroupIndex = 0
    let pos = 0
    let lineIndex = 0

    while (pos <= len) {
        let end = body.indexOf(EOL, pos)
        if (end === -1) end = len
        let lineEnd = end
        if (lineEnd > pos && body.charCodeAt(lineEnd - 1) === 13) {
            lineEnd--
        }
        const firstChar = lineEnd > pos ? body.charCodeAt(pos) : -1
        if (firstChar === 35 && lineEnd - pos >= 2 && body.charCodeAt(pos + 1) === 35) {
            // '##' 分组标题
            if (temp && temp.groupName) {
                wordsGroup.push(temp)
            }
            temp = createWordGroup(lastGroupIndex++, body.slice(pos + 3, lineEnd).trim(), [])
            lastItemIsEmptyLine = false
        } else {
            const t1 = body.indexOf('\t', pos)
            if (t1 !== -1 && t1 < lineEnd) {
                if (!temp) {
                    temp = createWordGroup(lastGroupIndex++, '', [])
                }
                temp.dict.push(wordFromSlice(body, pos, lineEnd, t1, lineIndex, createWord))
                lastItemIsEmptyLine = false
            } else if (firstChar === 35) {
                // '#' 注释行
                lastItemIsEmptyLine = false
            } else {
                if (!lastItemIsEmptyLine) {
                    if (temp) {
                        temp.groupName = temp.groupName || '未命名'
                        wordsGroup.push(temp)
                        temp = createWordGroup(lastGroupIndex++, '', [])
                    }
                }
                lastItemIsEmptyLine = true
            }
        }
        lineIndex++
        if (end === len) break
        pos = end + 1
    }

    console.log(`处理yaml码表文件：完成，共：${wordsGroup.length} 组，用时 ${Date.now() - startPoint} ms`)
    if (temp && temp.dict.length > 0) {
        wordsGroup.push(temp)
    }
    return { wordsOrigin: wordsGroup, lastIndex: lineIndex, lastGroupIndex }
}

function parseDictFile(fileContent, isForceProcessInUngroupMode, options) {
    const indexEndOfHeader = fileContent.indexOf('...')
    if (indexEndOfHeader < 0) {
        throw new Error('文件格式错误，没有 ... 这一行')
    }
    const headerEnd = indexEndOfHeader + 3
    const header = fileContent.substring(0, headerEnd)
    const isGroupMode = header.includes('dict_grouped: true')
    const body = fileContent.substring(headerEnd)
    const createWord = (options && options.createWord) || defaultCreateWord
    const createWordGroup = (options && options.createWordGroup) || defaultCreateWordGroup
    const isHydrated = !!(options && options.createWord && options.createWordGroup)
    let parsedBody

    if (isForceProcessInUngroupMode) {
        parsedBody = parseNormalMode(body, createWord)
    } else if (isGroupMode) {
        parsedBody = parseGroupMode(body, createWord, createWordGroup)
    } else {
        parsedBody = parseNormalMode(body, createWord)
    }

    return {
        header,
        indexEndOfHeader: headerEnd,
        isGroupMode: isForceProcessInUngroupMode ? false : isGroupMode,
        isHydrated,
        fileName: '',
        filePath: '',
        ...parsedBody,
    }
}

function serializeDictYaml(parsed) {
    const startPoint = Date.now()
    let yamlBody
    if (parsed.isGroupMode) {
        const groups = parsed.wordsOrigin
        const groupParts = new Array(groups.length)
        for (let g = 0; g < groups.length; g++) {
            const group = groups[g]
            const dict = group.dict
            const lines = new Array(dict.length)
            for (let i = 0; i < dict.length; i++) {
                lines[i] = wordToYamlString(dict[i])
            }
            groupParts[g] = `## ${group.groupName}${EOL}` + lines.join(EOL)
        }
        yamlBody = groupParts.join(EOL + EOL)
    } else {
        const words = parsed.wordsOrigin
        const lines = new Array(words.length)
        for (let i = 0; i < words.length; i++) {
            lines[i] = wordToYamlString(words[i])
        }
        yamlBody = lines.join(EOL)
    }
    const result = parsed.header + EOL + yamlBody
    console.log(`词条文本已生成，用时 ${Date.now() - startPoint} ms`)
    return result
}

function dictToPlainObject(dict) {
    if (dict.isGroupMode) {
        return {
            header: dict.header,
            isGroupMode: true,
            wordsOrigin: dict.wordsOrigin.map(group => ({
                id: group.id,
                groupName: group.groupName,
                dict: group.dict.map(w => ({
                    id: w.id,
                    code: w.code,
                    word: w.word,
                    priority: w.priority,
                    note: w.note,
                    indicator: w.indicator || '',
                })),
            })),
        }
    }
    return {
        header: dict.header,
        isGroupMode: false,
        wordsOrigin: dict.wordsOrigin.map(w => ({
            id: w.id,
            code: w.code,
            word: w.word,
            priority: w.priority,
            note: w.note,
            indicator: w.indicator || '',
        })),
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        parseDictFile,
        serializeDictYaml,
        dictToPlainObject,
        wordToYamlString,
        getUnicodeStringLength,
    }
}
