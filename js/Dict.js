// 字典对象
const Word = require("./Word")
const WordGroup = require("./WordGroup")
const {getUnicodeStringLength, markNonReactive} = require('./Utility')
const {parseDictFile, serializeDictYaml, dictToPlainObject} = require('./dictParseCore')

const EOL = '\n'

const PARSE_OPTIONS = {
    createWord: (id, code, word, priority, note, indicator) => new Word(id, code, word, priority, note, indicator),
    createWordGroup: (id, groupName, words) => new WordGroup(id, groupName, words),
}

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

function comparePriorityAbove(a, b) {
    if (a.code !== b.code) return a.code < b.code ? -1 : 1
    if (a.priority !== b.priority) return a.priority > b.priority ? -1 : 1
    return 0
}

function dedupeSortedById(list) {
    const len = list.length
    if (len <= 1) return list
    let write = 1
    for (let read = 1; read < len; read++) {
        if (list[read].id !== list[write - 1].id) {
            list[write++] = list[read]
        }
    }
    list.length = write
    return list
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

function insertWordsSorted(list, clones) {
    if (clones.length === 0) return list
    if (clones.length <= 16) {
        for (let i = 0; i < clones.length; i++) {
            const pos = findCodeInsertIndex(list, clones[i].code)
            list.splice(pos, 0, clones[i])
        }
        return list
    }
    clones.sort(compareByCode)
    const merged = new Array(list.length + clones.length)
    let i = 0
    let j = 0
    let k = 0
    while (i < list.length && j < clones.length) {
        if (list[i].code <= clones[j].code) {
            merged[k++] = list[i++]
        } else {
            merged[k++] = clones[j++]
        }
    }
    while (i < list.length) merged[k++] = list[i++]
    while (j < clones.length) merged[k++] = clones[j++]
    return markNonReactive(merged)
}

class Dict {
    /**
     * @param fileContent  词库内容
     * @param fileName
     * @param filePath
     * @param isForceProcessInUngroupMode 按照非分组模式读取词库
     * @param parsed  Worker 预解析结果
     */
    constructor(fileContent, fileName, filePath, isForceProcessInUngroupMode, parsed) {
        this.dictTypeName = 'Dict'
        this.filePath = filePath || ''
        this.fileName = fileName || ''
        this.header = null
        this.wordsOrigin = markNonReactive([])
        this.lastIndex = 0
        this.lastGroupIndex = 0
        this.isGroupMode = false
        this._dictSetExceptCharacter = null
        this._codeIndex = null

        if (parsed) {
            this.applyParsed(parsed, fileName, filePath)
        } else if (fileContent) {
            this.applyParsed(parseDictFile(fileContent, isForceProcessInUngroupMode, PARSE_OPTIONS), fileName, filePath)
        }
    }

    static get parseOptions() {
        return PARSE_OPTIONS
    }

    static fromParsed(parsed, fileName, filePath) {
        return new Dict(null, fileName, filePath, false, parsed)
    }

    get dictSetExceptCharacter() {
        if (!this._dictSetExceptCharacter) {
            const set = new Set()
            if (this.isGroupMode) {
                for (let g = 0; g < this.wordsOrigin.length; g++) {
                    const dict = this.wordsOrigin[g].dict
                    for (let i = 0; i < dict.length; i++) {
                        set.add(dict[i].word)
                    }
                }
            } else {
                for (let i = 0; i < this.wordsOrigin.length; i++) {
                    set.add(this.wordsOrigin[i].word)
                }
            }
            this._dictSetExceptCharacter = set
        }
        return this._dictSetExceptCharacter
    }

    set dictSetExceptCharacter(value) {
        this._dictSetExceptCharacter = value
    }

    invalidateIndexes() {
        this._codeIndex = null
        this._dictSetExceptCharacter = null
    }

    applyParsed(parsed, fileName, filePath) {
        this.fileName = fileName || parsed.fileName || this.fileName
        this.filePath = filePath || parsed.filePath || this.filePath
        this.header = parsed.header
        this.indexEndOfHeader = parsed.indexEndOfHeader
        this.isGroupMode = parsed.isGroupMode
        this.lastIndex = parsed.lastIndex
        this.lastGroupIndex = parsed.lastGroupIndex
        this._dictSetExceptCharacter = parsed.dictSetExceptCharacter ? new Set(parsed.dictSetExceptCharacter) : null
        this._codeIndex = null

        if (parsed.isHydrated) {
            this.wordsOrigin = parsed.isGroupMode ? parsed.wordsOrigin : markNonReactive(parsed.wordsOrigin)
        } else if (parsed.isGroupMode) {
            this.wordsOrigin = parsed.wordsOrigin.map(group => new WordGroup(
                group.id,
                group.groupName,
                group.dict.map(w => new Word(w.id, w.code, w.word, w.priority, w.note, w.indicator || ''))
            ))
        } else {
            this.wordsOrigin = markNonReactive(parsed.wordsOrigin.map(w => new Word(
                w.id, w.code, w.word, w.priority, w.note, w.indicator || ''
            )))
        }
    }

    buildCodeIndex() {
        const index = new Map()
        const addWord = (word) => {
            let bucket = index.get(word.code)
            if (!bucket) {
                bucket = []
                index.set(word.code, bucket)
            }
            bucket.push(word)
        }
        if (this.isGroupMode) {
            for (let g = 0; g < this.wordsOrigin.length; g++) {
                const dict = this.wordsOrigin[g].dict
                for (let i = 0; i < dict.length; i++) {
                    addWord(dict[i])
                }
            }
        } else {
            for (let i = 0; i < this.wordsOrigin.length; i++) {
                addWord(this.wordsOrigin[i])
            }
        }
        this._codeIndex = index
    }

    getWordsByCode(code) {
        if (!this._codeIndex) {
            this.buildCodeIndex()
        }
        return this._codeIndex.get(code) || []
    }

    toPlainObject() {
        return dictToPlainObject(this)
    }
    // 总的词条数量
    get countDictOrigin(){
        if (this.isGroupMode){
            let countOrigin = 0
            for (let i = 0; i < this.wordsOrigin.length; i++) {
                countOrigin += this.wordsOrigin[i].dict.length
            }
            return countOrigin
        } else {
            return this.wordsOrigin.length
        }
    }

    // 排序
    sort(groupIndex){
        let startPoint = Date.now()
        if (this.isGroupMode){ // group mode
            if (groupIndex !== -1){ // -1 代表全部
                this.wordsOrigin[groupIndex].dict.sort(compareByCode)
            } else {
                for (let i = 0; i < this.wordsOrigin.length; i++) {
                    this.wordsOrigin[i].dict.sort(compareByCode)
                }
            }
        } else {
            this.wordsOrigin.sort(compareByCode)
        }
        console.log(`Sort 用时 ${Date.now() - startPoint} ms`)
        this.invalidateIndexes()
    }

    /**
     * 查重，返回重复定义的字词，非编码
     * @param filterSingleCharacter 当包含单字时
     * @param isWithAllRepeatWord
     * @returns {*[]}
     */
    getRepetitionWords(filterSingleCharacter, isWithAllRepeatWord){
        let startPoint = Date.now()
        let wordMap = new Map()
        let addedOrigin = isWithAllRepeatWord ? new Set() : null
        let repeatedList = []
        const collect = (word) => {
            const matchedWord = wordMap.get(word.word)
            if (matchedWord !== undefined) {
                const charLen = getUnicodeStringLength(word.word)
                if (filterSingleCharacter ? charLen === 1 : charLen > 1) {
                    repeatedList.push(word)
                    if (isWithAllRepeatWord && matchedWord && !addedOrigin.has(matchedWord.id)) {
                        addedOrigin.add(matchedWord.id)
                        repeatedList.push(matchedWord)
                    }
                }
            } else {
                wordMap.set(word.word, word)
            }
        }

        if (this.isGroupMode){
            for (let g = 0; g < this.wordsOrigin.length; g++) {
                const wordGroup = this.wordsOrigin[g]
                const dict = wordGroup.dict
                for (let i = 0; i < dict.length; i++) {
                    const word = dict[i]
                    word.indicator = wordGroup.groupName  // +查重的每个词里都标记属于哪个分组
                    collect(word)
                }
            }
        } else {
            for (let i = 0; i < this.wordsOrigin.length; i++) {
                collect(this.wordsOrigin[i])
            }
        }

        repeatedList.sort(compareComparable)
        console.log('重复词条数量:未去重之前 ', repeatedList.length)
        dedupeSortedById(repeatedList)

        const repetitionWords = this.isGroupMode
            ? [new WordGroup(999, '重复的词条', repeatedList)]
            : repeatedList

        console.log(`查重完成，用时 ${Date.now() - startPoint} ms`)
        console.log('词条字典数量: ', wordMap.size)
        console.log('重复词条数量: ', repeatedList.length)
        console.log('重复 + 词条字典 = ', repeatedList.length + wordMap.size)
        return repetitionWords
    }


    /**
     * 获取与单字重码的词条
     * @returns {*[]}
     */
    getRepeatedWordsWithSameCode(){
        let startPoint = Date.now()
        let codeMap = new Map()
        let addedSingle = new Set()
        let repetitionWords = []

        // 生成单字 code map
        for (let i = 0; i < this.wordsOrigin.length; i++) {
            const word = this.wordsOrigin[i]
            if (getUnicodeStringLength(word.word) === 1) {
                codeMap.set(word.code, word)
            }
        }

        for (let i = 0; i < this.wordsOrigin.length; i++) {
            const word = this.wordsOrigin[i]
            const matchedWord = codeMap.get(word.code)
            if (matchedWord && getUnicodeStringLength(word.word) > 1) {
                repetitionWords.push(word) // 添加词条
                if (!addedSingle.has(matchedWord.id)) {
                    addedSingle.add(matchedWord.id)
                    repetitionWords.push(matchedWord) // 同时添加跟这个词条相同编码的单字
                }
            }
        }

        // 排序并去重
        repetitionWords.sort(comparePriorityAbove)
        dedupeSortedById(repetitionWords)

        console.log(`查重完成，用时 ${Date.now() - startPoint} ms`)
        console.log('词条字典数量: ', codeMap.size)
        console.log('重复词条数量: ', repetitionWords.length)
        console.log('重复 + 词条字典 = ', repetitionWords.length + codeMap.size)
        return repetitionWords
    }


    /**
     * 给所有词条添加权重
     * 添加规则：
     * 相同编码的词条，权重依次为 10 20 30 40 50
     * 这样以后添加词条的时候，都可以指定词条的特定位置
     */
    addCommonPriority(){
        this.sort()

        const PRIORITY_GAP = 10
        const words = this.wordsOrigin
        const len = words.length
        let start = 0
        while (start < len) {
            const code = words[start].code
            let end = start + 1
            while (end < len && words[end].code === code) {
                end++
            }
            const count = end - start
            for (let i = 0; i < count; i++) {
                words[start + i].priority = PRIORITY_GAP * (count - i)
            }
            start = end
        }
    }

    /**
     * 添加新 Word
     * @param word Word
     * @param groupIndex Number
     */
    addNewWord(word, groupIndex){
        if(this.isGroupMode){
            if (groupIndex !== -1){
                this.wordsOrigin[groupIndex].dict.push(word)
            } else {
                let newWordGroup = new WordGroup(this.lastGroupIndex++,'- 未命名 -',[word])
                this.wordsOrigin.unshift(newWordGroup) // 添加到第一组
            }
            this.lastIndex = this.lastIndex + 1
            this.invalidateIndexes()
        } else {
            this.addWordToDictInOrder(word)
        }
    }

    // 依次序添加 words
    addWordsInOrder(words, groupIndex){
        let startPoint = Date.now()
        const clones = words.map(word => {
            const wordInsert = word.clone()
            wordInsert.setId(this.lastIndex++)
            return wordInsert
        })
        if (this.isGroupMode && groupIndex !== -1){
            this.wordsOrigin[groupIndex].dict = insertWordsSorted(this.wordsOrigin[groupIndex].dict, clones)
        } else {
            this.wordsOrigin = insertWordsSorted(this.wordsOrigin, clones)
        }
        console.log(`添加 ${words.length } 条词条到指定码表, 用时 ${Date.now() - startPoint} ms`)
        this.invalidateIndexes()
    }

    // 依次序添加 word
    addWordToDictInOrder(word){
        const wordInsert = word.clone() // 断开与别一个 dict 的引用链接，新建一个 word 对象，不然两个 dict 引用同一个 word
        wordInsert.setId(this.lastIndex++) // 给新的 words 一个新的唯一 id
        const insetPosition = findCodeInsertIndex(this.wordsOrigin, wordInsert.code)
        this.wordsOrigin.splice(insetPosition, 0, wordInsert)
        this.invalidateIndexes()
    }


    // 依次序添加 word groupMode
    addWordToDictInOrderWithGroup(words, groupIndex){
        const clones = words.map(word => {
            const wordInsert = word.clone()
            wordInsert.id = this.lastIndex++ // 使用全局递增 id，避免跨分组出现重复 id
            return wordInsert
        })
        this.wordsOrigin[groupIndex].dict = insertWordsSorted(this.wordsOrigin[groupIndex].dict, clones)
        this.invalidateIndexes()
    }


    // 删除词条（分组模式下保留空分组）
    deleteWords(wordIdSet){
        if (this.isGroupMode){
            for (let i = 0; i < this.wordsOrigin.length; i++) {
                this.wordsOrigin[i].dict = markNonReactive(this.wordsOrigin[i].dict.filter(item => !wordIdSet.has(item.id)))
            }
        } else {
            this.wordsOrigin = markNonReactive(this.wordsOrigin.filter(item => !wordIdSet.has(item.id)))
        }
        this.invalidateIndexes()
    }

    addGroupBeforeId(groupIndex){
        this.wordsOrigin.splice(groupIndex,0,new WordGroup(this.lastGroupIndex++,'',[],true))
    }

    // 分组模式：删除分组
    deleteGroup(groupId){
        console.log('要删除的分组 id: ',groupId)
        this.wordsOrigin = this.wordsOrigin.filter(group => group.id !== groupId)
        this.invalidateIndexes()
    }
    // 转为 yaml String
    toYamlString(){
        return serializeDictYaml(this)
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

}

module.exports =  Dict
