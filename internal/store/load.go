// 加载 JSON 存储文件时的公共防护：识别「合法但语义为空」的形态，
// 避免把截断/被清空成 {}、null、空白 的文件当作正常空库，导致下一次写入静默覆盖原数据
package store

import (
	"bytes"
	"encoding/json"
)

// isEmptyJSON 判断 JSON 字节是否为「空值形态」：空白、null、{}。
// 这三种形态 json.Unmarshal 都返回 nil 错误，但会把结构体字段清零；
// 若不清除该文件，用户历史/预设会在下一次 Add/Save 时被单条记录整文件覆盖。
// 注意：{"entries":null} 是本程序自身写出的空库形态（json.Marshal(nil slice) 得 null），
// 不在此列，否则每次清空历史都会误改名 .corrupt-*。
func isEmptyJSON(b []byte) bool {
	t := bytes.TrimSpace(b)
	if len(t) == 0 || string(t) == "null" {
		return true
	}
	var probe map[string]json.RawMessage
	if err := json.Unmarshal(t, &probe); err != nil {
		return false // 解析出错不算空（调用方已按损坏改名）
	}
	return len(probe) == 0
}
