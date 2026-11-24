// 平台定义：每个平台有自己的工作流目录，任务提交走 client.Provider
package catalog

type Platform struct {
	ID      string     `json:"id"`
	Name    string     `json:"name"`
	Catalog []Workflow `json:"-"`
}

// Platforms 已支持的平台列表，新平台在此追加
var Platforms = []Platform{
	{ID: "autodl", Name: "AutoDL", Catalog: autodlWorkflows},
	{ID: "runninghub", Name: "RunningHub", Catalog: runninghubWorkflows},
	{ID: "sensenova", Name: "SenseNova (商汤日日新)", Catalog: sensenovaWorkflows},
}

// FindPlatform 按 ID 查找平台
func FindPlatform(id string) *Platform {
	for i := range Platforms {
		if Platforms[i].ID == id {
			return &Platforms[i]
		}
	}
	return nil
}

// FindWorkflowIn 在平台的工作流目录中按 ID 查找工作流
func FindWorkflowIn(p *Platform, id string) *Workflow {
	for i := range p.Catalog {
		if p.Catalog[i].ID == id {
			return &p.Catalog[i]
		}
	}
	return nil
}
