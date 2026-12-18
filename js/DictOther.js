// 其它字典对象
const Word = require("./Word")
const {getUnicodeStringLength, markNonReactive} = require('./Utility')

const EOL = '\n'

function compareByCode(a, b) {
    if (a.code < b.code) return -1
    if (a.code > b.code) return 1
    return 0
}

function compareComparable(a, b) {
    if (a.word !== b.word) return a.word < b.word ? -1 : 1
    if (a.code !== b.code) return a.code < b.code ? -1 : 1
    const idA = String(a.id)
    const idB = String(b.id)
    if (idA !== idB) return idA < idB ? -1 : 1
    if (a.priority !== b.priority) return a.priority < b.priority ? -1 : 1
    if (a.note !== b.note) return a.note < b.note ? -1 : 1
    return 0
}

function findCodeInsertIndex(list, code) {
    let low = 0
    let high = list.length
    while (low < high) {
        const mid = (low + high) >>> 1
        if (list[mid].code <= code) {
            low = mid + 1
        } else {
            high = mid
        }
    }
    return low
}


class DictOther {
    constructor(fileContent, fileName, filePath, seperator, dictFormat) {
        this.dictTypeName = 'DictOther'
        this.filePath = filePath // 文件路径
        this.fileName = fileName // 文件路径
        this.lastIndex = 0 // 最后一个 Index 的值，用于新添加词时，作为唯一的 id 传入
        this.seperator = seperator ||' ' // 默认间隔符为空格
        this.dictFormat = dictFormat || 'cww' // 码表格式： 一码多词什么的 cww: 一码多词 | wc: 一词一码 | cw: 一码一词
        this.characterMap = new Map() // 单字码表，用于根据此生成词语码表
        this.wordsOrigin = markNonReactive(this.getDictWordsInNormalMode(fileContent))
    }
    // 总的词条数量
    get countDictOrigin(){
        return this.wordsOrigin.length
    }

    // 设置 seperator
    setSeperator(seperator){
        this.seperator = seperator
    }
    // 设置 dictFormat
    setDictFormat(dictFormat){
        this.dictFormat = dictFormat
    }

    // 获取指定字数的词条组
    getWordsLengthOf(length){
        switch (length){
            case 0:
                return this.wordsOrigin
            case 1:
            case 2:
            case 3:
            case 4:
                return this.wordsOrigin.filter(word => getUnicodeStringLength(word.word) === length)
            default:
                return this.wordsOrigin.filter(word => getUnicodeStringLength(word.word) > 4)
        }
    }

    // 查重，返回重复定义的字词
    // includeCharacter 当包含单字时
    getRepetitionWords(filterSingleCharacter, isWithAllRepeatWord){
        let startPoint = Date.now()
        let wordMap = new Map()
        let addedOrigin = isWithAllRepeatWord ? new Set() : null
        let repetitionWords = []
        for (let i = 0; i < this.wordsOrigin.length; i++) {
            const word = this.wordsOrigin[i]
            const matchedWord = wordMap.get(word.word)
            if (matchedWord !== undefined) {
                const charLen = getUnicodeStringLength(word.word)
                if (filterSingleCharacter ? charLen === 1 : charLen > 1) {
                    repetitionWords.push(word)
                    if (isWithAllRepeatWord && matchedWord && !addedOrigin.has(matchedWord.id)) {
                        addedOrigin.add(matchedWord.id)
                        repetitionWords.push(matchedWord)
                    }
                }
            } else {
                wordMap.set(word.word, word)
            }
        }

        repetitionWords.sort(compareComparable)
        console.log('重复词条数量:未去重之前 ', repetitionWords.length)

        if (repetitionWords.length > 1) {
            let write = 1
            for (let read = 1; read < repetitionWords.length; read++) {
                if (repetitionWords[read].id !== repetitionWords[write - 1].id) {
                    repetitionWords[write++] = repetitionWords[read]
                }
            }
            repetitionWords.length = write
        }
        console.log(`查重完成，用时 ${Date.now() - startPoint} ms`)
        console.log('词条字典数量: ', wordMap.size)
        console.log('重复词条数量: ', repetitionWords.length)
        console.log('重复 + 词条字典 = ', repetitionWords.length + wordMap.size)
        return repetitionWords
    }

    // 返回所有 word
    getDictWordsInNormalMode(fileContent){
        let startPoint = Date.now()
        const len = fileContent ? fileContent.length : 0
        const words = []
        const isPureWord = this.dictFormat === 'w'
        const sep = this.seperator
        let pos = 0
        let lineCount = 0
        let validLines = 0

        while (pos <= len) {
            let end = fileContent.indexOf(EOL, pos)
            if (end === -1) end = len
            lineCount++
            let lineEnd = end
            if (lineEnd > pos && fileContent.charCodeAt(lineEnd - 1) === 13) {
                lineEnd--
            }
            const sepIdx = isPureWord ? 0 : fileContent.indexOf(sep, pos)
            if (isPureWord || (sepIdx !== -1 && sepIdx < lineEnd)) {
                validLines++
                const line = fileContent.slice(pos, lineEnd)
                const currentWords = this.getWordsFromLine(line)
                for (let j = 0; j < currentWords.length; j++) {
                    const currentWord = currentWords[j]
                    words.push(currentWord)
                    if (getUnicodeStringLength(currentWord.word) === 1
                        && currentWord.code.length >= 2
                        && !this.characterMap.has(currentWord.word)) {
                        this.characterMap.set(currentWord.word, currentWord.code)
                    }
                }
            }
            if (end === len) break
            pos = end + 1
        }
        this.lastIndex = lineCount + 1
        console.log('正常词条的行数：', validLines)
        console.log(`处理文件完成，共：${words.length} 条，用时 ${Date.now() - startPoint} ms`)
        return words
    }

    // 排序
    sort(){
        let startPoint = Date.now()
        this.wordsOrigin.sort(compareByCode)
        console.log(`排序用时 ${Date.now() - startPoint} ms`)
    }


    // 依次序添加 words
    addWordsInOrder(words){
        let startPoint = Date.now()
        if (!words || words.length === 0) return
        this.sort()
        const clones = words.map(word => {
            const wordInsert = word.clone()
            wordInsert.setId(this.lastIndex++)
            return wordInsert
        })
        if (clones.length <= 16) {
            for (let i = 0; i < clones.length; i++) {
                const pos = findCodeInsertIndex(this.wordsOrigin, clones[i].code)
                this.wordsOrigin.splice(pos, 0, clones[i])
            }
        } else {
            clones.sort(compareByCode)
            const list = this.wordsOrigin
            const merged = new Array(list.length + clones.length)
            let i = 0, j = 0, k = 0
            while (i < list.length && j < clones.length) {
                merged[k++] = list[i].code <= clones[j].code ? list[i++] : clones[j++]
            }
            while (i < list.length) merged[k++] = list[i++]
            while (j < clones.length) merged[k++] = clones[j++]
            this.wordsOrigin = markNonReactive(merged)
        }
        console.log(`添加 ${words.length } 条词条到指定码表, 用时 ${Date.now() - startPoint} ms`)
    }

    // 依次序添加 word
    addWordToDictInOrder(word){
        this.sort() // 插入之前排序码表
        let wordInsert = word.clone() // 断开与别一个 dict 的引用链接，新建一个 word 对象，不然两个 dict 引用同一个 word
        wordInsert.setId(this.lastIndex++) // 给新的 words 一个新的唯一 id
        const insetPosition = findCodeInsertIndex(this.wordsOrigin, wordInsert.code)
        this.wordsOrigin.splice(insetPosition, 0, wordInsert)
    }


    // 删除词条
    deleteWords(wordIdSet){
        this.wordsOrigin = markNonReactive(this.wordsOrigin.filter(item => !wordIdSet.has(item.id)))
    }

    // 转为 String
    toYamlString(){
        return this.wordsOrigin
            .map(item => item.toYamlString())
            .join(EOL)
    }

    toExportString(seperator, dictFormat){
        let startPoint = Date.now()
        const lines = []
        switch (dictFormat){
            case 'cww': {
                const codeMap = new Map() // code: [word, word, word]
                for (let i = 0; i < this.wordsOrigin.length; i++) {
                    const word = this.wordsOrigin[i]
                    const code = word.code
                    let bucket = codeMap.get(code)
                    if (!bucket) {
                        bucket = []
                        codeMap.set(code, bucket)
                    }
                    bucket.push(word.word)
                }
                codeMap.forEach((wordArray, code) => {
                    lines.push(code + seperator + wordArray.join(seperator))
                })
                break
            }
            case 'cw':
                for (let i = 0; i < this.wordsOrigin.length; i++) {
                    lines.push(this.wordsOrigin[i].toFileString(seperator, true))
                }
                break
            case 'wc':
            case 'rime_auto':
                for (let i = 0; i < this.wordsOrigin.length; i++) {
                    lines.push(this.wordsOrigin[i].toFileString(seperator, false))
                }
                break
            case 'w':
                for (let i = 0; i < this.wordsOrigin.length; i++) {
                    lines.push(this.wordsOrigin[i].word)
                }
                break
            default:
                return ''
        }
        const fileContentString = lines.length > 0 ? lines.join(EOL) + EOL : ''
        console.log(`词条文本已生成，用时 ${Date.now() - startPoint} ms`)
        return fileContentString
    }

    // 在 origin 中调换两个词条的位置
    exchangePositionInOrigin(word1, word2){
        // 确保 word1 在前
        if (parseInt(word1.id) > parseInt(word2.id)){
            let temp = word1
            word1 = word2
            word2 = temp
        }
        let idx1 = -1
        let idx2 = -1
        for(let i=0; i<this.wordsOrigin.length; i++){
            let tempWord = this.wordsOrigin[i]
            if (idx1 === -1 && tempWord.isEqualTo(word1)){
                idx1 = i
            } else if (idx2 === -1 && tempWord.isEqualTo(word2)){
                idx2 = i
            }
            if (idx1 !== -1 && idx2 !== -1) break
        }
        if (idx1 !== -1) this.wordsOrigin[idx1] = word2
        if (idx2 !== -1) this.wordsOrigin[idx2] = word1
    }

    // 从一条词条字符串中获取 word 对象
    // 一编码对应多词
    getWordsFromLine(lineStr){
        let wordArray = lineStr.split(this.seperator)
        let words = []
        let code, word, priority
        switch (this.dictFormat){
            case 'cww':
                code = wordArray[0]
                for(let i=1; i<wordArray.length;i++){
                    words.push(new Word(this.lastIndex, code, wordArray[i]))
                    this.lastIndex = this.lastIndex + 1
                }
                return words
            case 'cw':
                code = wordArray[0]
                word = wordArray[1]
                return [new Word(this.lastIndex++, code, word)]
            case 'wc':
                word = wordArray[0]
                code = wordArray[1]
                return [new Word(this.lastIndex++, code, word)]
            case 'w':
                word = wordArray[0]
                // code = getCodeFromWord(word)
                return [new Word(this.lastIndex++, '', word)]
            case 'rime_auto':
                word = wordArray[0]
                code = wordArray[1]
                priority = wordArray[2]
                return [new Word(this.lastIndex++, code, word, priority)]
        }
    }
}


module.exports = DictOther
